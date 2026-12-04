#pragma once
#include <lm.h>
#include <sddl.h>
#include <shellapi.h>
#include <objbase.h>

// Read-only ABI. Status: 0 unknown, 1 ready, 2 setup required, 3 new logon
// required, 4 unsupported. Setup: 0 idle, 1 prompting, 2 running, 3 complete,
// 4 cancelled, 5 failed. No exported diagnostic starts a process or changes ACLs.
struct FpsAccessStatus {
    unsigned state, error, token_has_group, is_group_member, elevated;
    unsigned auto_attempted, setup_state, setup_error;
    wchar_t user_sid[192];
};
static_assert(sizeof(FpsAccessStatus) == 416, "Lua access status ABI changed");

namespace fps_access {
std::mutex mutex;
unsigned setup_state = 0, setup_error = 0;
struct Identity {
    std::vector<BYTE> user, groups;
    std::wstring sid, machine, guard;
    bool token_group = false, elevated = false, member = false;
};
bool token_information(HANDLE token, TOKEN_INFORMATION_CLASS kind, std::vector<BYTE>& bytes) {
    DWORD size = 0;
    GetTokenInformation(token, kind, nullptr, 0, &size);
    if (!size || size > 1024 * 1024) return false;
    bytes.resize(size);
    return GetTokenInformation(token, kind, bytes.data(), size, &size) != FALSE;
}
std::wstring machine_key() {
    wchar_t value[256]{}; DWORD size = sizeof(value);
    if (RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Cryptography", L"MachineGuid",
        RRF_RT_REG_SZ, nullptr, value, &size) == ERROR_SUCCESS) {
        std::wstring key(value);
        if (!key.empty() && key.size() < 128 && key.find_first_not_of(L"0123456789abcdefABCDEF-") == std::wstring::npos) return key;
    }
    DWORD length = 256;
    return GetComputerNameW(value, &length) ? std::wstring(value, length) : L"";
}
ULONG membership(Identity& identity, PSID group_sid) {
    wchar_t name[256]{}, domain[256]{}; DWORD name_length = 256, domain_length = 256; SID_NAME_USE use;
    if (!LookupAccountSidW(nullptr, group_sid, name, &name_length, domain, &domain_length, &use)) return GetLastError();
    DWORD_PTR resume = 0;
    for (unsigned page = 0; page < 64; ++page) {
        LPBYTE bytes = nullptr; DWORD read = 0, total = 0;
        const auto code = NetLocalGroupGetMembers(nullptr, name, 0, &bytes, 32768, &read, &total, &resume);
        if (code != NERR_Success && code != ERROR_MORE_DATA) { if (bytes) NetApiBufferFree(bytes); return code; }
        auto members = reinterpret_cast<LOCALGROUP_MEMBERS_INFO_0*>(bytes);
        const auto user = reinterpret_cast<TOKEN_USER*>(identity.user.data());
        const auto groups = reinterpret_cast<TOKEN_GROUPS*>(identity.groups.data());
        for (DWORD i = 0; i < read && !identity.member; ++i) {
            identity.member = EqualSid(members[i].lgrmi0_sid, user->User.Sid) != FALSE;
            for (DWORD j = 0; !identity.member && groups && j < groups->GroupCount; ++j) {
                if ((groups->Groups[j].Attributes & SE_GROUP_ENABLED) && EqualSid(members[i].lgrmi0_sid, groups->Groups[j].Sid)) identity.member = true;
            }
        }
        if (bytes) NetApiBufferFree(bytes);
        if (identity.member || code == NERR_Success) return ERROR_SUCCESS;
    }
    return ERROR_MORE_DATA;
}
ULONG identity(Identity& output) {
    HANDLE token = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return GetLastError();
    const bool queried = token_information(token, TokenUser, output.user) && token_information(token, TokenGroups, output.groups);
    const ULONG error = queried ? ERROR_SUCCESS : GetLastError();
    TOKEN_ELEVATION elevation{}; DWORD length = 0;
    output.elevated = GetTokenInformation(token, TokenElevation, &elevation, sizeof(elevation), &length) && elevation.TokenIsElevated;
    CloseHandle(token);
    if (!queried) return error;
    auto user = reinterpret_cast<TOKEN_USER*>(output.user.data());
    LPWSTR text = nullptr;
    if (!ConvertSidToStringSidW(user->User.Sid, &text)) return GetLastError();
    output.sid = text; LocalFree(text);
    if (output.sid.size() >= 192 || output.sid.compare(0, 4, L"S-1-") || output.sid.find_first_not_of(L"S-0123456789") != std::wstring::npos) return ERROR_INVALID_SID;
    output.machine = machine_key();
    if (output.machine.empty()) return ERROR_INVALID_COMPUTERNAME;
    output.guard = L"Software\\FPSOverlayPlus\\ETWAccess\\" + output.machine + L"\\" + output.sid;
    PSID group_sid = nullptr;
    if (!ConvertStringSidToSidW(L"S-1-5-32-559", &group_sid)) return GetLastError();
    BOOL enabled = FALSE;
    const bool checked = CheckTokenMembership(nullptr, group_sid, &enabled) != FALSE;
    const ULONG checked_error = checked ? ERROR_SUCCESS : GetLastError();
    output.token_group = enabled != FALSE;
    const ULONG members_error = membership(output, group_sid); LocalFree(group_sid);
    if (output.token_group || output.elevated) return ERROR_SUCCESS;
    return checked_error ? checked_error : members_error;
}
bool attempted(const Identity& identity) {
    HKEY key = nullptr;
    const auto code = RegOpenKeyExW(HKEY_CURRENT_USER, identity.guard.c_str(), 0, KEY_READ, &key);
    if (key) RegCloseKey(key);
    return code == ERROR_SUCCESS;
}
ULONG claim(const Identity& identity, bool automatic, bool& already) {
    HKEY key = nullptr; DWORD disposition = 0;
    const auto code = RegCreateKeyExW(HKEY_CURRENT_USER, identity.guard.c_str(), 0, nullptr, 0, KEY_SET_VALUE, nullptr, &key, &disposition);
    if (code != ERROR_SUCCESS) return code;
    already = automatic && disposition != REG_CREATED_NEW_KEY;
    DWORD value = 1;
    const auto written = RegSetValueExW(key, L"Attempted", 0, REG_DWORD, reinterpret_cast<const BYTE*>(&value), sizeof(value));
    RegCloseKey(key); return written;
}
void status(FpsAccessStatus& output) {
    output = {};
    Identity value; output.error = identity(value);
    output.token_has_group = value.token_group; output.is_group_member = value.member; output.elevated = value.elevated;
    output.auto_attempted = !value.guard.empty() && attempted(value);
    if (value.sid.size() < 192) std::copy(value.sid.begin(), value.sid.end(), output.user_sid);
    output.state = value.token_group || value.elevated ? 1 : output.error ? 0 : value.member ? 3 : 2;
    { std::lock_guard<std::mutex> lock(mutex); output.setup_state = setup_state; output.setup_error = setup_error; }
    if (!value.guard.empty()) {
        const std::wstring name = L"Local\\FPSOverlayPlus-EtwSetup-" + value.machine + L"-" + value.sid;
        HANDLE other = OpenEventW(SYNCHRONIZE, FALSE, name.c_str());
        if (other) { if (output.setup_state != 1 && output.setup_state != 2) { output.setup_state = 1; output.setup_error = 0; } CloseHandle(other); }
    }
}
std::wstring base64(const std::wstring& value) {
    static const wchar_t alphabet[] = L"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const auto bytes = reinterpret_cast<const BYTE*>(value.data()); const size_t size = value.size() * sizeof(wchar_t);
    std::wstring encoded; encoded.reserve((size + 2) / 3 * 4);
    for (size_t i = 0; i < size; i += 3) {
        const unsigned a = bytes[i], b = i + 1 < size ? bytes[i + 1] : 0, c = i + 2 < size ? bytes[i + 2] : 0;
        encoded += alphabet[a >> 2]; encoded += alphabet[((a & 3) << 4) | (b >> 4)];
        encoded += i + 1 < size ? alphabet[((b & 15) << 2) | (c >> 6)] : L'=';
        encoded += i + 2 < size ? alphabet[c & 63] : L'=';
    }
    return encoded;
}
std::wstring setup_program(const std::wstring& sid) {
    // Only a SID obtained from this process's TokenUser is interpolated. The
    // elevated process receives code by value, never a mutable cache .ps1 path.
    return L"$targetSid=[Security.Principal.SecurityIdentifier]::new('" + sid + LR"PS(')
$ErrorActionPreference='Stop'
$env:PSModulePath=$PSHOME+'\Modules'
try {
 $principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
 if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){exit 5}
 $module=$PSHOME+'\Modules\Microsoft.PowerShell.LocalAccounts'
 Import-Module $module -ErrorAction Stop
 $groupSid=[Security.Principal.SecurityIdentifier]::new('S-1-5-32-559')
 try { Microsoft.PowerShell.LocalAccounts\Add-LocalGroupMember -SID $groupSid -Member $targetSid.Value -ErrorAction Stop }
 catch { if($_.FullyQualifiedErrorId -notlike 'MemberExists*'){throw} }
 exit 0
} catch { exit 1 }
)PS";
}
struct Job { std::wstring sid; HMODULE module = nullptr; HANDLE gate = nullptr; };
DWORD WINAPI worker(void* parameter) {
    auto job = std::unique_ptr<Job>(static_cast<Job*>(parameter));
    const HMODULE module = job->module; const HANDLE gate = job->gate;
    ULONG error = ERROR_SUCCESS; unsigned state = 5;
    const auto initialized = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    try {
        wchar_t system[32768]{}; const UINT length = GetSystemDirectoryW(system, 32768);
        if (!length || length >= 32768) error = GetLastError();
        else {
            const std::wstring executable = std::wstring(system, length) + L"\\WindowsPowerShell\\v1.0\\powershell.exe";
            const std::wstring parameters = L"-NoLogo -NoProfile -NonInteractive -EncodedCommand " + base64(setup_program(job->sid));
            SHELLEXECUTEINFOW launch{}; launch.cbSize = sizeof(launch);
            launch.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
            launch.lpVerb = L"runas"; launch.lpFile = executable.c_str(); launch.lpParameters = parameters.c_str();
            launch.lpDirectory = system; launch.nShow = SW_HIDE;
            if (!ShellExecuteExW(&launch)) error = GetLastError();
            else if (!launch.hProcess) error = ERROR_INVALID_HANDLE;
            else {
                { std::lock_guard<std::mutex> lock(mutex); setup_state = 2; }
                const auto waited = WaitForSingleObject(launch.hProcess, 60000);
                DWORD exit_code = 1;
                if (waited == WAIT_OBJECT_0 && GetExitCodeProcess(launch.hProcess, &exit_code)) { error = exit_code; state = error ? 5 : 3; }
                else error = waited == WAIT_TIMEOUT ? ERROR_TIMEOUT : GetLastError();
                CloseHandle(launch.hProcess);
            }
        }
    } catch (...) { error = ERROR_UNHANDLED_EXCEPTION; }
    if (error == ERROR_CANCELLED) state = 4;
    { std::lock_guard<std::mutex> lock(mutex); setup_error = error; setup_state = state; }
    if (SUCCEEDED(initialized)) CoUninitialize();
    CloseHandle(gate); job.reset();
    // The detached thread pins this DLL while UAC is pending. A LuaVM reload
    // cannot unload its code. The process itself remains free to exit normally.
    FreeLibraryAndExitThread(module, 0);
    return 0;
}
// Result: 0 launched, 1 not needed, 2 already attempted, 3 already running,
// 4 failed. Polling status reports asynchronous UAC cancellation separately.
unsigned request(bool automatic) {
    Identity value; const ULONG error = identity(value);
    if (error || value.token_group || value.elevated || value.member) {
        if (!error) return 1;
        std::lock_guard<std::mutex> lock(mutex); setup_error = error; setup_state = 5; return 4;
    }
    const std::wstring gate_name = L"Local\\FPSOverlayPlus-EtwSetup-" + value.machine + L"-" + value.sid;
    // Allocate before taking native handles: nothrow covers allocation, while
    // moving the validated SID avoids a throwing string copy after DLL pinning.
    auto job = std::unique_ptr<Job>(new (std::nothrow) Job{ std::move(value.sid) });
    if (!job) {
        std::lock_guard<std::mutex> lock(mutex); setup_error = ERROR_NOT_ENOUGH_MEMORY; setup_state = 5; return 4;
    }
    SetLastError(ERROR_SUCCESS);
    HANDLE gate = CreateEventW(nullptr, TRUE, FALSE, gate_name.c_str()); const ULONG gate_error = GetLastError();
    if (!gate || gate_error == ERROR_ALREADY_EXISTS) {
        if (gate) { CloseHandle(gate); return 3; }
        std::lock_guard<std::mutex> lock(mutex); setup_error = gate_error; setup_state = 5; return 4;
    }
    bool already = false; const auto claimed = claim(value, automatic, already);
    if (claimed || already) { CloseHandle(gate); if (already) return 2; std::lock_guard<std::mutex> lock(mutex); setup_error = claimed; setup_state = 5; return 4; }
    HMODULE module = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, reinterpret_cast<LPCWSTR>(&worker), &module)) {
        const auto code = GetLastError(); CloseHandle(gate); std::lock_guard<std::mutex> lock(mutex); setup_error = code; setup_state = 5; return 4;
    }
    { std::lock_guard<std::mutex> lock(mutex); setup_error = 0; setup_state = 1; }
    job->module = module; job->gate = gate;
    HANDLE thread = CreateThread(nullptr, 0, worker, job.get(), 0, nullptr);
    if (!thread) {
        const auto code = GetLastError();
        FreeLibrary(module); CloseHandle(gate); std::lock_guard<std::mutex> lock(mutex); setup_error = code; setup_state = 5; return 4;
    }
    job.release();
    CloseHandle(thread); return 0;
}
}

extern "C" __declspec(dllexport) int fps_get_access_status(FpsAccessStatus* output) {
    if (!output) return 0;
    try { fps_access::status(*output); } catch (...) { *output = {}; output->error = ERROR_UNHANDLED_EXCEPTION; }
    return 1;
}
extern "C" __declspec(dllexport) unsigned fps_request_access_setup(unsigned automatic) {
    if (automatic > 1) return 4;
    try { return fps_access::request(automatic != 0); }
    catch (...) { std::lock_guard<std::mutex> lock(fps_access::mutex); fps_access::setup_error = ERROR_UNHANDLED_EXCEPTION; fps_access::setup_state = 5; return 4; }
}
