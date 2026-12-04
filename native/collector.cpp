#include <windows.h>
#include <tlhelp32.h>
#include <evntrace.h>
#include <condition_variable>
#include <thread>
#include <deque>
#include <mutex>
#include <atomic>
#include <unordered_map>
#include <algorithm>
#include <memory>
#include <string>
#include <cwctype>
#include <cstddef>
#include <vector>
#include "PresentMonTraceConsumer.hpp"
#include "PresentMonTraceSession.hpp"
#include "frame-window.hpp"

// Loaded ONLY into Millennium's Lua backend, never into a game process.
// No process memory access, no hooks, no driver and no PresentMon service.
struct FpsSample {
    unsigned int pid;
    unsigned int status; // 0 idle, 1 collecting, 2 fresh FPS, 3 stale, 4 stopped/error
    unsigned int error;
    unsigned int frames;
    double fps;
    double age_ms;
    double collector_cpu_ms;
    unsigned long long working_set_bytes;
};
static_assert(sizeof(FpsSample) == 48, "Lua FFI sample ABI must remain 48 bytes");
static_assert(offsetof(FpsSample, fps) == 16 && offsetof(FpsSample, working_set_bytes) == 40,
    "Lua FFI sample field alignment changed");

namespace {
std::mutex api_mutex;
std::atomic<unsigned> last_start_stage{0};

std::wstring collector_module_name() {
    HMODULE module = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
        reinterpret_cast<LPCWSTR>(&api_mutex), &module)) return L"fps-native";
    std::vector<wchar_t> path(32768);
    const DWORD length = GetModuleFileNameW(module, path.data(), static_cast<DWORD>(path.size()));
    if (!length || length >= path.size()) return L"fps-native";
    const std::wstring image(path.data(), length);
    const auto separator = image.find_last_of(L"\\/");
    return image.substr(separator == std::wstring::npos ? 0 : separator + 1);
}

bool excluded(const std::wstring& name) {
    std::wstring normalized(name);
    std::transform(normalized.begin(), normalized.end(), normalized.begin(), towlower);
    static const wchar_t* helpers[] = {
        L"steam.exe", L"steamwebhelper.exe", L"steamservice.exe", L"steamerrorreporter.exe", L"steamerrorreporter64.exe",
        L"gameoverlayui.exe", L"gameoverlayui64.exe", L"millennium.luavm64.exe", L"explorer.exe",
        L"crashhandler.exe", L"crashhandler64.exe", L"crashreporter.exe", L"crashpad_handler.exe",
        L"werfault.exe", L"werfaultsecure.exe", L"wermgr.exe", L"conhost.exe", L"cmd.exe", L"powershell.exe",
        L"pwsh.exe", L"rundll32.exe", L"dllhost.exe"
    };
    for (const auto* helper : helpers) if (normalized == helper) return true;
    return false;
}

std::wstring without_namespace(std::wstring path) {
    if (path.compare(0, 8, L"\\\\?\\UNC\\") == 0) return L"\\\\" + path.substr(8);
    if (path.compare(0, 4, L"\\\\?\\") == 0) return path.substr(4);
    return path;
}

bool absolute_path(const std::wstring& path) {
    if (path.size() >= 3 && iswalpha(path[0]) && path[1] == L':' && path[2] == L'\\') return true;
    if (path.size() < 5 || path[0] != L'\\' || path[1] != L'\\') return false;
    const auto server_end = path.find(L'\\', 2);
    return server_end != std::wstring::npos && server_end > 2 && server_end + 1 < path.size();
}

bool normalize_path(const std::wstring& input, std::wstring& output) {
    if (input.empty() || input.size() >= 32767) return false;
    std::wstring path = without_namespace(input);
    std::replace(path.begin(), path.end(), L'/', L'\\');
    if (!absolute_path(path)) return false;
    for (size_t i = 0; i < path.size(); ++i) {
        const wchar_t c = path[i];
        if (c < 32 || c == L'*' || c == L'?' || c == L'<' || c == L'>' || c == L'|' || c == L'"' ||
            (c == L':' && i != 1)) return false;
    }
    std::vector<wchar_t> buffer(32768);
    const DWORD length = GetFullPathNameW(path.c_str(), static_cast<DWORD>(buffer.size()), buffer.data(), nullptr);
    if (length == 0 || length >= buffer.size()) return false;
    output.assign(buffer.data(), length);
    while (output.size() > 3 && output.back() == L'\\') output.pop_back();
    return true;
}

bool volume_or_share_root(const std::wstring& path) {
    if (path.size() == 3 && path[1] == L':' && path[2] == L'\\') return true;
    if (path.compare(0, 2, L"\\\\") == 0) {
        const auto server_end = path.find(L'\\', 2);
        return server_end == std::wstring::npos || path.find(L'\\', server_end + 1) == std::wstring::npos;
    }
    return false;
}

bool final_path(const std::wstring& path, std::wstring& output) {
    HANDLE file = CreateFileW(path.c_str(), 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    std::vector<wchar_t> buffer(32768);
    const DWORD length = GetFinalPathNameByHandleW(file, buffer.data(), static_cast<DWORD>(buffer.size()), FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    CloseHandle(file);
    return length > 0 && length < buffer.size() && normalize_path(std::wstring(buffer.data(), length), output);
}

bool inside_directory(const std::wstring& path, const std::wstring& directory) {
    return path.size() > directory.size() && path[directory.size()] == L'\\' &&
        CompareStringOrdinal(path.c_str(), static_cast<int>(directory.size()), directory.c_str(),
            static_cast<int>(directory.size()), TRUE) == CSTR_EQUAL;
}

struct InstallDirectory { std::wstring supplied, canonical; };

bool install_directory(const wchar_t* input, InstallDirectory& directory) {
    if (!input || !normalize_path(input, directory.supplied) || volume_or_share_root(directory.supplied)) return false;
    const DWORD attributes = GetFileAttributesW(directory.supplied.c_str());
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY) &&
        final_path(directory.supplied, directory.canonical) && !volume_or_share_root(directory.canonical);
}

bool game_process_path(DWORD pid, const InstallDirectory& directory) {
    if (pid == 0 || pid == 4 || pid == GetCurrentProcessId()) return false;
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    std::vector<wchar_t> image(32768);
    DWORD length = static_cast<DWORD>(image.size()), exit_code = 0;
    const bool queried = QueryFullProcessImageNameW(process, 0, image.data(), &length) &&
        GetExitCodeProcess(process, &exit_code) && exit_code == STILL_ACTIVE;
    CloseHandle(process);
    if (!queried) return false;
    std::wstring normalized, canonical;
    if (!normalize_path(std::wstring(image.data(), length), normalized)) return false;
    const auto filename = normalized.find_last_of(L'\\');
    if (filename == std::wstring::npos || excluded(normalized.substr(filename + 1))) return false;
    // Resolve candidate files too: a junction below the install folder must not escape its boundary.
    if (!inside_directory(normalized, directory.supplied) && !inside_directory(normalized, directory.canonical)) return false;
    return final_path(normalized, canonical) && inside_directory(canonical, directory.canonical);
}

struct GameWindows {
    std::unordered_map<DWORD, unsigned long long> candidates;
    DWORD foreground_pid = 0;
};

BOOL CALLBACK collect_game_window(HWND window, LPARAM parameter) {
    auto& windows = *reinterpret_cast<GameWindows*>(parameter);
    if (!IsWindowVisible(window) || IsIconic(window) || GetWindow(window, GW_OWNER) != nullptr ||
        (GetWindowLongPtrW(window, GWL_STYLE) & WS_CHILD) || (GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOOLWINDOW)) return TRUE;
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    const auto candidate = windows.candidates.find(pid);
    if (candidate == windows.candidates.end()) return TRUE;
    RECT client{};
    if (!GetClientRect(window, &client)) return TRUE;
    const LONG width = client.right - client.left, height = client.bottom - client.top;
    if (width < 256 || height < 144) return TRUE;
    const auto area = static_cast<unsigned long long>(width) * static_cast<unsigned long long>(height);
    candidate->second = (std::max)(candidate->second, area);
    return TRUE;
}

struct Collector {
    DWORD pid;
    HANDLE process;
    DWORD process_error = ERROR_SUCCESS;
    std::atomic<ULONGLONG> lease{GetTickCount64()};
    HANDLE stop_event = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    std::thread owner;
    std::mutex mutex;
    std::condition_variable initialized;
    bool ready = false;
    ULONG result = ERROR_IO_PENDING;
    FpsSample sample{};

    explicit Collector(DWORD target) : pid(target), process(nullptr) {
        process = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, target);
        if (!process) process_error = GetLastError();
        sample.pid = target;
    }
    ~Collector() { stop(); if (stop_event) CloseHandle(stop_event); if (process) CloseHandle(process); }
    void stop() { if (stop_event) SetEvent(stop_event); if (owner.joinable()) owner.join(); }

    void run() noexcept {
        try { capture(); }
        catch (...) {
            std::lock_guard<std::mutex> lock(mutex);
            sample.status = 4;
            sample.error = ERROR_UNHANDLED_EXCEPTION;
            result = ERROR_UNHANDLED_EXCEPTION;
            ready = true;
            initialized.notify_all();
        }
    }

    void capture() {
        PMTraceConsumer consumer;
        consumer.mTrackDisplay = false;
        consumer.mTrackGPU = false;
        consumer.mTrackGPUVideo = false;
        consumer.mTrackInput = false;
        consumer.mTrackFrameType = false;
        consumer.mTrackPMMeasurements = false;
        consumer.mTrackAppTiming = false;
        consumer.mFilteredProcessIds = true;
        consumer.AddTrackedProcessForFiltering(pid);
        PMTraceSession session;
        session.mPMConsumer = &consumer;
        // Multiple content-addressed DLL builds can coexist during an update.
        // Each image owns a deterministic, descriptive name. The runtime cache
        // filename includes the DLL's content identity, so a newer loaded build
        // cannot collide with an older one in the same backend process. Never
        // terminate an existing session or create random orphan-session names.
        const std::wstring name = L"FPSOverlayPlus-" + std::to_wstring(GetCurrentProcessId()) + L"-" +
            collector_module_name();
        const ULONG start_result = session.Start(nullptr, name.c_str());
        {
            std::lock_guard<std::mutex> lock(mutex);
            result = start_result;
            sample.error = start_result;
            sample.status = start_result == ERROR_SUCCESS ? 1 : 4;
            ready = true;
            initialized.notify_all();
        }
        if (start_result != ERROR_SUCCESS) { session.Stop(); return; }

        TRACEHANDLE trace_handle = session.mTraceHandle;
        std::atomic<ULONG> trace_result{ERROR_SUCCESS};
        std::thread trace_thread;
        // The scope guard always closes ETW before joining the consumer thread.
        struct TraceGuard {
            PMTraceSession& session; std::thread& thread;
            ~TraceGuard() { session.Stop(); if (thread.joinable()) thread.join(); }
        } guard{session, trace_thread};
        trace_thread = std::thread([&] {
            trace_result = ProcessTrace(&trace_handle, 1, nullptr, nullptr);
            SetEvent(stop_event);
        });

        LARGE_INTEGER frequency;
        QueryPerformanceFrequency(&frequency);
        FrameWindow frame_window;
        std::vector<std::shared_ptr<PresentEvent>> presents;
        std::vector<ProcessEvent> processes;
        ULONGLONG last_cpu_query = 0;
        double collector_cpu_ms = 0;
        ULONGLONG sample_deadline = GetTickCount64() + 100;
        for (;;) {
            const ULONGLONG before_wait = GetTickCount64();
            const DWORD wait_ms = sample_deadline > before_wait ? static_cast<DWORD>(sample_deadline - before_wait) : 0;
            if (WaitForSingleObject(stop_event, wait_ms) != WAIT_TIMEOUT) break;
            // Include collection work in the cadence, and never catch up missed
            // samples with a burst of flushes after a busy system resumes.
            sample_deadline = GetTickCount64() + 100;
            if (GetTickCount64() - lease.load() > 15000 || WaitForSingleObject(process, 0) == WAIT_OBJECT_0) break;
            // ETW's automatic real-time flush timer has a one-second minimum.
            // Flush only this plugin's session at the bounded sample cadence so
            // partially filled buffers do not hold low-rate game frames for a
            // full second. No ETL file, per-frame callback or busy wait is used.
            struct FlushProperties { EVENT_TRACE_PROPERTIES properties; wchar_t name[512]; } flush{};
            flush.properties.Wnode.BufferSize = sizeof(flush);
            flush.properties.LoggerNameOffset = offsetof(FlushProperties, name);
            const ULONG flush_result = ControlTraceW(session.mSessionHandle, nullptr, &flush.properties, EVENT_TRACE_CONTROL_FLUSH);
            if (flush_result != ERROR_SUCCESS) { trace_result = flush_result; break; }
            consumer.DequeuePresentEvents(presents);
            consumer.DequeueProcessEvents(processes);
            bool process_stopped = false;
            for (const auto& process : processes) if (process.ProcessId == pid && !process.IsStartEvent) process_stopped = true;
            processes.clear();
            if (process_stopped) break;
            LARGE_INTEGER now;
            QueryPerformanceCounter(&now);
            for (const auto& present : presents) {
                if (present->ProcessId != pid || present->IsLost) continue;
                frame_window.add(present->SwapChainAddress, present->PresentStartTime);
            }
            presents.clear();
            const FrameStats stats = frame_window.sample(now.QuadPart, frequency.QuadPart);
            FpsSample next{};
            next.pid = pid;
            next.status = stats.fresh ? 2 : stats.has_frames ? 3 : 1;
            next.age_ms = stats.age_ms;
            next.fps = stats.fps;
            next.frames = stats.count;
            const ULONGLONG current_time = GetTickCount64();
            if (last_cpu_query == 0 || current_time - last_cpu_query >= 1000) {
                FILETIME creation, exit, kernel, user;
                if (GetProcessTimes(GetCurrentProcess(), &creation, &exit, &kernel, &user)) {
                    ULARGE_INTEGER k, u; k.LowPart = kernel.dwLowDateTime; k.HighPart = kernel.dwHighDateTime;
                    u.LowPart = user.dwLowDateTime; u.HighPart = user.dwHighDateTime;
                    collector_cpu_ms = (k.QuadPart + u.QuadPart) / 10000.0;
                }
                last_cpu_query = current_time;
            }
            next.collector_cpu_ms = collector_cpu_ms;
            std::lock_guard<std::mutex> lock(mutex);
            sample = next;
        }
        {
            std::lock_guard<std::mutex> lock(mutex);
            sample.status = 4;
            const ULONG code = trace_result.load();
            sample.error = code == ERROR_SUCCESS || code == ERROR_CANCELLED ? 0 : code;
        }
    }
};
std::unique_ptr<Collector> active;
}

extern "C" __declspec(dllexport) unsigned int fps_find_process(const wchar_t* name) {
    if (!name || !*name || excluded(name)) return 0;
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return 0;
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    DWORD result = 0;
    if (Process32FirstW(snapshot, &entry)) {
        do { if (_wcsicmp(entry.szExeFile, name) == 0) {
            if (result != 0) { result = 0; break; } // Ambiguous process names are not selected silently.
            result = entry.th32ProcessID;
        } }
        while (Process32NextW(snapshot, &entry));
    }
    CloseHandle(snapshot);
    return result;
}

extern "C" __declspec(dllexport) unsigned int fps_start(unsigned int pid) {
    std::lock_guard<std::mutex> lock(api_mutex);
    last_start_stage = 1; // Target process validation, before any ETW request.
    active.reset();
    if (pid == 0 || pid == GetCurrentProcessId()) return ERROR_INVALID_PARAMETER;
    active = std::make_unique<Collector>(pid);
    if (!active->stop_event) { active.reset(); return ERROR_NOT_ENOUGH_MEMORY; }
    if (!active->process) { const DWORD error = active->process_error; active.reset(); return error ? error : ERROR_INVALID_PARAMETER; }
    last_start_stage = 2;
    Collector* collector = active.get();
    active->owner = std::thread([collector] { collector->run(); });
    std::unique_lock<std::mutex> sample_lock(active->mutex);
    if (!active->initialized.wait_for(sample_lock, std::chrono::seconds(5), [collector] { return collector->ready; })) return ERROR_TIMEOUT;
    return active->result;
}

extern "C" __declspec(dllexport) unsigned int fps_get_last_start_stage() { return last_start_stage.load(); }

extern "C" __declspec(dllexport) unsigned int fps_find_game_process(const wchar_t* folder, unsigned int preferred_pid) {
    InstallDirectory directory;
    if (!install_directory(folder, directory)) return 0;
    if (preferred_pid && game_process_path(preferred_pid, directory)) return preferred_pid;
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return 0;
    GameWindows windows;
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    if (Process32FirstW(snapshot, &entry)) do {
        if (!excluded(entry.szExeFile) && game_process_path(entry.th32ProcessID, directory)) windows.candidates.emplace(entry.th32ProcessID, 0);
    } while (Process32NextW(snapshot, &entry));
    CloseHandle(snapshot);
    if (windows.candidates.empty()) return 0;
    GetWindowThreadProcessId(GetForegroundWindow(), &windows.foreground_pid);
    EnumWindows(collect_game_window, reinterpret_cast<LPARAM>(&windows));
    const auto foreground = windows.candidates.find(windows.foreground_pid);
    if (foreground != windows.candidates.end() && foreground->second > 0) return foreground->first;
    DWORD selected = 0;
    unsigned long long largest = 0;
    bool ambiguous = false;
    for (const auto& item : windows.candidates) {
        if (item.second > largest) { selected = item.first; largest = item.second; ambiguous = false; }
        else if (item.second != 0 && item.second == largest) ambiguous = true;
    }
    if (ambiguous) return 0;
    if (selected) return selected;
    // A single game executable is unambiguous even before its first window or
    // while minimized. Multiple launcher/helper candidates still need a window.
    return windows.candidates.size() == 1 ? windows.candidates.begin()->first : 0;
}

extern "C" __declspec(dllexport) void fps_stop() {
    std::lock_guard<std::mutex> lock(api_mutex);
    active.reset();
}

extern "C" __declspec(dllexport) int fps_read(FpsSample* output) {
    if (!output) return 0;
    std::lock_guard<std::mutex> lock(api_mutex);
    if (!active) { *output = {}; return 1; }
    active->lease = GetTickCount64();
    std::lock_guard<std::mutex> sample_lock(active->mutex);
    *output = active->sample;
    return 1;
}

#include "etw-access.hpp"
