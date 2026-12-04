local millennium = require("millennium")
local utils = require("utils")
local json = require("json")
local ffi = require("ffi")
local native = nil
local active_pid = 0
local active_app_id = 0
local active_folder = nil
local last_error = 0
local last_start_error = 0
local last_start_stage = "unknown"
ffi.cdef[[
typedef struct {
    unsigned int pid;
    unsigned int status;
    unsigned int error;
    unsigned int frames;
    double fps;
    double age_ms;
    double collector_cpu_ms;
    unsigned long long working_set_bytes;
} FpsSample;
typedef struct {
    unsigned int state, error, token_has_group, is_group_member, elevated;
    unsigned int auto_attempted, setup_state, setup_error;
    wchar_t user_sid[192];
} FpsAccessStatus;
unsigned int fps_find_game_process(const wchar_t* install_directory, unsigned int preferred_pid);
unsigned int fps_start(unsigned int pid);
unsigned int fps_get_last_start_stage(void);
int fps_get_access_status(FpsAccessStatus* output);
unsigned int fps_request_access_setup(unsigned int automatic);
void fps_stop(void);
int fps_read(FpsSample* output);
int MultiByteToWideChar(unsigned int codepage, unsigned long flags, const char* input, int length, wchar_t* output, int capacity);
int WideCharToMultiByte(unsigned int codepage, unsigned long flags, const wchar_t* input, int length,
    char* output, int capacity, const char* default_character, int* used_default_character);
unsigned long GetEnvironmentVariableW(const wchar_t* name, wchar_t* output, unsigned long capacity);
void* LoadLibraryExW(const wchar_t* path, void* file, unsigned long flags);
int FreeLibrary(void* module);
unsigned long GetLastError(void);
int CreateDirectoryW(const wchar_t* path, void* security);
void* CreateFileW(const wchar_t* path, unsigned long access, unsigned long sharing, void* security,
    unsigned long creation, unsigned long flags, void* template_file);
int ReadFile(void* file, void* output, unsigned long size, unsigned long* read, void* overlapped);
int WriteFile(void* file, const void* input, unsigned long size, unsigned long* written, void* overlapped);
int CloseHandle(void* handle);
]]
local function wide_utf8(value, kernel)
    local length = kernel.MultiByteToWideChar(65001, 8, value, #value, nil, 0)
    if length == 0 then return nil end
    local wide = ffi.new("wchar_t[?]", length + 1)
    if kernel.MultiByteToWideChar(65001, 8, value, #value, wide, length) == 0 then return nil end
    return wide
end
local function user_cache_directory(kernel)
    -- Read the Windows environment as UTF-16. Lua's narrow getenv can corrupt
    -- profile names outside the active Windows codepage.
    local name = wide_utf8("LOCALAPPDATA", kernel)
    local required = tonumber(kernel.GetEnvironmentVariableW(name, nil, 0))
    if required == 0 or required > 32767 then return nil end
    local wide = ffi.new("wchar_t[?]", required)
    local length = tonumber(kernel.GetEnvironmentVariableW(name, wide, required))
    if length == 0 or length >= required then return nil end
    local count = kernel.WideCharToMultiByte(65001, 128, wide, length, nil, 0, nil, nil)
    if count == 0 then return nil end
    local encoded = ffi.new("char[?]", count)
    if kernel.WideCharToMultiByte(65001, 128, wide, length, encoded, count, nil, nil) == 0 then return nil end
    local path = ffi.string(encoded, count):gsub("/", "\\"):gsub("\\+$", "")
    -- Only a rooted profile path is eligible; an invalid environment value
    -- must never place an executable in the current working directory.
    if not path:match("^%a:\\") and not path:match("^\\\\[^\\]+\\[^\\]+") then return nil end
    return path .. "\\FPSOverlayPlus\\cache"
end
local function ensure_directory(path, kernel)
    local wide = wide_utf8(path, kernel)
    if not wide then return false, "Invalid UTF-8 native cache path" end
    if kernel.CreateDirectoryW(wide, nil) ~= 0 then return true end
    local code = tonumber(kernel.GetLastError())
    if code == 183 then return true end -- ERROR_ALREADY_EXISTS
    if code ~= 3 then return false, code end -- ERROR_PATH_NOT_FOUND
    local parent = path:match("^(.*)[/\\][^/\\]+$")
    if not parent or #parent < 3 or parent == path then return false, code end
    local ok, err = ensure_directory(parent, kernel)
    if not ok then return false, err end
    if kernel.CreateDirectoryW(wide, nil) ~= 0 then return true end
    code = tonumber(kernel.GetLastError())
    return code == 183, code
end
local function cache_matches(wide, bytes, kernel)
    local file = kernel.CreateFileW(wide, 0x80000000, 7, nil, 3, 128, nil) -- read, share all, open existing
    if file == ffi.cast("void*", -1) then return false end
    local output = ffi.new("unsigned char[?]", #bytes + 1)
    local count = ffi.new("unsigned long[1]")
    local read = kernel.ReadFile(file, output, #bytes + 1, count, nil)
    kernel.CloseHandle(file)
    return read ~= 0 and tonumber(count[0]) == #bytes and ffi.string(output, count[0]) == bytes
end
local function write_cache(wide, bytes, kernel)
    local file = kernel.CreateFileW(wide, 0x40000000, 1, nil, 2, 128, nil) -- write, share read, create/replace
    if file == ffi.cast("void*", -1) then return false, tonumber(kernel.GetLastError()) end
    local count = ffi.new("unsigned long[1]")
    local written = kernel.WriteFile(file, bytes, #bytes, count, nil)
    local code = tonumber(kernel.GetLastError())
    kernel.CloseHandle(file)
    return written ~= 0 and tonumber(count[0]) == #bytes, code
end
local function load_native()
    if native then return true end
    if ffi.os ~= "Windows" or ffi.arch ~= "x64" then return false, "windowsRequired" end
    local bytes = millennium.assets.read("assets/fps-native.dll")
    if not bytes then return false, "nativeMissing" end
    local kernel = ffi.load("kernel32")
    local base = user_cache_directory(kernel)
    if not base then
        local install = millennium.get_install_path():gsub("/", "\\"):gsub("\\+$", "")
        base = install .. "\\cache\\fps-overlay-plus"
    end
    local ok, err = ensure_directory(base, kernel)
    if not ok then return false, "nativeLoadFailed", tostring(err) end
    -- Use a content-specific filename: Windows cannot overwrite a loaded DLL,
    -- including when a newer build keeps the same plugin version. The hash is
    -- only a cache key; exact bytes below remain the source of truth.
    -- The SDK hash accepts a NUL-terminated string, so hash binary-safe base64.
    local cache_key = tostring(utils.hash(utils.base64_encode(bytes))):gsub("[^%w%-]", "_")
    local filename = "fps-native-" .. cache_key .. "-" .. #bytes .. ".dll"
    local target = base .. "\\" .. filename
    local wide = wide_utf8(target, kernel)
    if not wide then return false, "nativeLoadFailed", "Invalid UTF-8 native cache path" end
    -- Use wide file APIs too; SDK file helpers use ANSI paths on Windows.
    if not cache_matches(wide, bytes, kernel) then
        local written, write_error = write_cache(wide, bytes, kernel)
        if not written then return false, "nativeLoadFailed", tostring(write_error) end
    end
    -- LuaJIT's ffi.load uses the ANSI loader on Windows. Load the absolute UTF-16
    -- path first so Steam folders containing Cyrillic or other scripts work.
    -- All native dependencies are Windows system DLLs, never files from PATH.
    local preloaded = kernel.LoadLibraryExW(wide, nil, 0x00000800) -- LOAD_LIBRARY_SEARCH_SYSTEM32
    if preloaded == nil then return false, "nativeLoadFailed", "LoadLibraryExW: " .. tonumber(kernel.GetLastError()) end
    -- The ASCII basename resolves the already loaded module. ffi.load owns its
    -- reference; release our temporary preload reference on either outcome.
    local loaded, module = pcall(ffi.load, filename)
    kernel.FreeLibrary(preloaded)
    if not loaded then return false, "nativeLoadFailed", tostring(module) end
    native = module
    return true
end
local function reset_capture()
    if native then native.fps_stop() end
    active_pid = 0; active_app_id = 0; active_folder = nil; last_error = 0
end
local function access_status()
    if ffi.os ~= "Windows" or ffi.arch ~= "x64" then return {state="unsupported",error=50,autoAttempted=false,setupState="idle",setupError=0} end
    local loaded, reason, detail = load_native()
    if not loaded then return {state="unknown",error=0,reason=reason,detail=detail,autoAttempted=false,setupState="idle",setupError=0} end
    local output = ffi.new("FpsAccessStatus[1]")
    local ok, result = pcall(function() return native.fps_get_access_status(output) end)
    if not ok or result == 0 then return {state="unknown",error=1,autoAttempted=false,setupState="idle",setupError=0} end
    local value = output[0]
    local sid = {}
    for i = 0, 191 do
        local character = tonumber(value.user_sid[i])
        if character == 0 then break end
        if character > 127 then return {state="unknown",error=1337,autoAttempted=false,setupState="idle",setupError=0} end
        sid[#sid+1] = string.char(character)
    end
    local states = {[0]="unknown",[1]="ready",[2]="setupRequired",[3]="restartRequired",[4]="unsupported"}
    local setup = {[0]="idle",[1]="prompting",[2]="running",[3]="complete",[4]="cancelled",[5]="failed"}
    return {state=states[tonumber(value.state)] or "unknown",error=tonumber(value.error),userSid=table.concat(sid),
        tokenHasGroup=value.token_has_group ~= 0,isGroupMember=value.is_group_member ~= 0,elevated=value.elevated ~= 0,
        autoAttempted=value.auto_attempted ~= 0,setupState=setup[tonumber(value.setup_state)] or "idle",setupError=tonumber(value.setup_error)}
end
---@ffi
---@return string
function get_access_status()
    return json.encode(access_status())
end
local function request_access(automatic)
    if automatic then
        local settings = millennium.config.get("settings") or {}
        if settings.enabled ~= true or settings.hidden == true or settings.showFps == false or active_pid ~= 0 then
            return {state="notNeeded",error=0}
        end
        -- Process ACL failures are not ETW permission failures. An automatic
        -- request after a failed start is eligible only for ETW access denied.
        if last_start_error ~= 0 and not (last_start_error == 5 and last_start_stage == "etw") then
            return {state="notNeeded",error=last_start_error,stage=last_start_stage}
        end
    end
    local before = access_status()
    if before.state ~= "setupRequired" then
        return {state=(before.state == "ready" or before.state == "restartRequired") and "notNeeded" or "failed",error=before.error,reason=before.reason}
    end
    local ok, code = pcall(function() return native.fps_request_access_setup(automatic and 1 or 0) end)
    if not ok then return {state="failed",error=1} end
    local after = access_status()
    local results = {[0]="launched",[1]="notNeeded",[2]="alreadyAttempted",[3]="running",[4]="failed"}
    return {state=results[tonumber(code)] or "failed",error=after.setupError or after.error or 0,autoAttempted=after.autoAttempted}
end
---@ffi
---@return string
function auto_request_access_setup()
    return json.encode(request_access(true))
end
---@ffi
---@return string
function request_access_setup()
    return json.encode(request_access(false))
end
---@ffi
---@return string
function get_settings()
    local settings = millennium.config.get("settings") or {}
    local migrated = settings.processName ~= nil
    settings.processName = nil
    if settings.updateMs == 1000 or settings.updateMs == 2000 then
        settings.updateMs = 100
        migrated = true
    end
    if migrated then millennium.config.set("settings", settings) end
    return json.encode(settings)
end
---@ffi
---@param encoded string
---@return boolean
function save_settings(encoded)
    if type(encoded) ~= "string" or #encoded > 8192 then return false end
    local ok, settings = pcall(json.decode, encoded)
    if not ok or type(settings) ~= "table" then return false end
    settings.processName = nil
    local success = millennium.config.set("settings", settings)
    if settings.enabled ~= true or settings.hidden == true or settings.showFps == false then reset_capture() end
    return success == true
end
local function resolve_game(folder, app_id)
    local settings = millennium.config.get("settings") or {}
    if settings.enabled ~= true or settings.hidden == true then return {ok=false, reason="disabled"} end
    if type(folder) ~= "string" or #folder < 4 or #folder > 32760 or folder:find("%z") or
        type(app_id) ~= "number" or app_id ~= math.floor(app_id) or app_id <= 0 or app_id >= 2147483648 then
        return {ok=false, reason="invalidGame"}
    end
    local loaded, reason, detail = load_native()
    if not loaded then return {ok=false, reason=reason, detail=detail} end
    local kernel = ffi.load("kernel32")
    local wide = wide_utf8(folder, kernel)
    if not wide then return {ok=false, reason="readFolderFailed"} end
    local preferred = active_app_id == app_id and active_folder == folder and active_pid or 0
    local pid = tonumber(native.fps_find_game_process(wide, preferred))
    if pid == 0 then return {ok=false, waiting=true} end
    return {ok=true, pid=pid}
end
---@ffi
---@param install_folder string
---@param app_id number
---@return string
function resolve_counter(install_folder, app_id)
    return json.encode(resolve_game(install_folder, app_id))
end
---@ffi
---@param install_folder string
---@param app_id number
---@param expected_pid number
---@return string
function start_counter(install_folder, app_id, expected_pid)
    local resolved = resolve_game(install_folder, app_id)
    if not resolved.ok then return json.encode(resolved) end
    local pid = resolved.pid
    if pid ~= expected_pid then return json.encode({ok=false, waiting=true}) end
    if active_pid ~= pid or active_app_id ~= app_id then
        last_error = tonumber(native.fps_start(pid))
        last_start_error = last_error
        last_start_stage = ({[1]="process",[2]="etw"})[tonumber(native.fps_get_last_start_stage())] or "unknown"
        active_pid = last_error == 0 and pid or 0
        active_app_id = last_error == 0 and app_id or 0
        active_folder = last_error == 0 and install_folder or nil
    end
    return json.encode({ok=last_error == 0, error=last_error, pid=pid, stage=last_start_stage})
end
---@ffi
---@return string
function read_counter()
    if not native or active_pid == 0 then return json.encode({status=0, error=last_error}) end
    local sample = ffi.new("FpsSample[1]")
    native.fps_read(sample)
    local s = sample[0]
    if s.status == 4 then active_pid = 0 end
    return json.encode({pid=tonumber(s.pid), status=tonumber(s.status), error=tonumber(s.error),
        fps=tonumber(s.fps), ageMs=tonumber(s.age_ms), frames=tonumber(s.frames), collectorCpuMs=tonumber(s.collector_cpu_ms)})
end
---@ffi
---@return boolean
function stop_counter()
    reset_capture()
    return true
end
local font_assets = {
    ["JetBrains Mono"] = "assets/fonts/jetbrains-mono.woff2",
    ["Roboto Mono"] = "assets/fonts/roboto-mono.woff2",
    ["Roboto Condensed"] = "assets/fonts/roboto-condensed.woff2",
    ["Tektur"] = "assets/fonts/tektur.woff2",
}
---@ffi
---@param family string
---@return string
function get_font(family)
    local path = font_assets[family]
    if not path then return "" end
    local bytes = millennium.assets.read(path)
    if not bytes or #bytes > 262144 then return "" end
    return utils.base64_encode(bytes)
end
return {
    on_load = function() millennium.ready() end,
    on_unload = reset_capture,
}
