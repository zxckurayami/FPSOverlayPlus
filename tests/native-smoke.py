"""Loads the helper into the test process. Never injects it into another process."""
import ctypes
import ctypes.wintypes as win
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile

if os.name != "nt" or ctypes.sizeof(ctypes.c_void_p) != 8:
    raise SystemExit("Native checks require 64-bit Python on Windows")

project = Path(__file__).resolve().parents[1]
dll_path = project / "assets" / "fps-native.dll"


def native_imports(path):
    """Inspect PE imports without dumpbin, a compiler, or third-party packages."""
    data = path.read_bytes()
    assert data[:2] == b"MZ", "Not a Windows executable"
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[pe:pe + 4] == b"PE\0\0"
    machine, sections = struct.unpack_from("<HH", data, pe + 4)
    assert machine == 0x8664, "The distributed DLL must be x64"
    optional = pe + 24
    assert struct.unpack_from("<H", data, optional)[0] == 0x20B, "Expected PE32+"
    optional_size = struct.unpack_from("<H", data, pe + 20)[0]
    section_table = optional + optional_size

    def offset(rva):
        if rva < struct.unpack_from("<I", data, optional + 60)[0]:
            return rva
        for index in range(sections):
            section = section_table + index * 40
            virtual_size, address, raw_size, raw_offset = struct.unpack_from("<IIII", data, section + 8)
            if address <= rva < address + max(virtual_size, raw_size):
                return raw_offset + rva - address
        raise AssertionError(f"Invalid PE RVA: {rva}")

    import_rva = struct.unpack_from("<I", data, optional + 112 + 8)[0]
    delay_rva = struct.unpack_from("<I", data, optional + 112 + 13 * 8)[0]
    assert delay_rva == 0, "Review any new delayed native dependencies before publishing"
    cursor = offset(import_rva)
    names = []
    while any(data[cursor:cursor + 20]):
        name = offset(struct.unpack_from("<I", data, cursor + 12)[0])
        names.append(data[name:data.index(b"\0", name)].decode("ascii").lower())
        cursor += 20
    expected = {"advapi32.dll", "tdh.dll", "user32.dll", "kernel32.dll"}
    assert set(names) == expected, f"Unexpected external dependency: {names}"
    return sorted(names)


def alternate_install_smoke():
    """Exercise the loader and process finder from unrelated Unicode folders."""
    probe = project / "build" / "native" / "tests" / "fps-portability-probe.exe"
    assert probe.is_file(), "Build native targets before running the portability test"
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LoadLibraryExW.argtypes = [win.LPCWSTR, win.HANDLE, win.DWORD]
    kernel.LoadLibraryExW.restype = win.HMODULE
    kernel.LoadLibraryA.argtypes = [ctypes.c_char_p]
    kernel.LoadLibraryA.restype = win.HMODULE
    kernel.FreeLibrary.argtypes = [win.HMODULE]
    kernel.FreeLibrary.restype = win.BOOL

    with tempfile.TemporaryDirectory(prefix="fps-portability-") as temp:
        root = Path(temp) / "Другой Steam с пробелами" / "缓存"
        game = root / "steamapps" / "common" / "Игра с пробелами"
        game.mkdir(parents=True)
        cache = root / "cache"
        cache.mkdir()
        copied_dll = cache / "fps-native-portability-copy.dll"
        shutil.copyfile(dll_path, copied_dll)
        executable = game / "portable-game.exe"
        shutil.copyfile(probe, executable)
        # Match backend's Unicode preload + ASCII basename handoff to LuaJIT.
        wide_handle = kernel.LoadLibraryExW(str(copied_dll), None, 0x800)
        assert wide_handle, f"Unicode System32-only load failed: {ctypes.get_last_error()}"
        narrow_handle = kernel.LoadLibraryA(copied_dll.name.encode("ascii"))
        try:
            assert narrow_handle == wide_handle, "ASCII handoff did not reuse the preloaded module"
            isolated = ctypes.CDLL(None, handle=narrow_handle)
            isolated.fps_find_game_process.argtypes = [win.LPCWSTR, win.UINT]
            isolated.fps_find_game_process.restype = win.UINT
            child = subprocess.Popen([str(executable)], stdout=subprocess.PIPE,
                                     creationflags=subprocess.CREATE_NO_WINDOW)
            try:
                assert child.stdout.readline().strip() == b"ready"
                assert isolated.fps_find_game_process(str(game), 0) == child.pid
                assert isolated.fps_find_game_process(str(game), child.pid) == child.pid
                assert isolated.fps_find_game_process(str(root / "unrelated"), child.pid) == 0
            finally:
                child.terminate()
                child.wait(timeout=10)
                child.stdout.close()
            assert isolated.fps_find_game_process(str(game), child.pid) == 0
        finally:
            if narrow_handle:
                kernel.FreeLibrary(narrow_handle)
            kernel.FreeLibrary(wide_handle)
    return "passed"

class Sample(ctypes.Structure):
    _fields_ = [("pid", win.UINT), ("status", win.UINT), ("error", win.UINT), ("frames", win.UINT),
                ("fps", ctypes.c_double), ("age_ms", ctypes.c_double),
                ("cpu_ms", ctypes.c_double), ("working_set", ctypes.c_ulonglong)]


def independent_collectors_smoke():
    """Distinct loaded builds must not share or stop each other's ETW session."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.FreeLibrary.argtypes = [win.HMODULE]
    kernel.FreeLibrary.restype = win.BOOL
    with tempfile.TemporaryDirectory(prefix="fps-independent-collectors-") as temp:
        libraries = []
        try:
            for index in range(2):
                path = Path(temp) / f"fps-native-independent-{index}.dll"
                shutil.copyfile(dll_path, path)
                library = ctypes.CDLL(str(path), winmode=0x800)
                library.fps_start.argtypes = [win.UINT]
                library.fps_start.restype = win.UINT
                library.fps_stop.argtypes = []
                library.fps_stop.restype = None
                library.fps_read.argtypes = [ctypes.POINTER(Sample)]
                library.fps_read.restype = ctypes.c_int
                libraries.append(library)
            results = [library.fps_start(os.getppid()) for library in libraries]
            assert all(code in (0, 5) for code in results), f"Independent ETW session failed: {results}"
            assert results[0] == results[1], f"Independent ETW access differed: {results}"
            libraries[0].fps_stop()
            remaining = Sample()
            assert libraries[1].fps_read(ctypes.byref(remaining)) == 1
            if results[1] == 0:
                assert remaining.pid == os.getppid() and remaining.status in (1, 2, 3), \
                    "Stopping one build stopped another build's capture"
            else:
                assert remaining.status == 4 and remaining.error == 5
            return {"start_results": results, "independent_stop": "passed"}
        finally:
            for library in reversed(libraries):
                library.fps_stop()
            for library in libraries:
                kernel.FreeLibrary(library._handle)


imports = native_imports(dll_path)
relocation = alternate_install_smoke()
independent = independent_collectors_smoke()
native = ctypes.CDLL(str(dll_path), winmode=0x800)
native.fps_start.argtypes = [win.UINT]
native.fps_start.restype = win.UINT
native.fps_find_process.argtypes = [win.LPCWSTR]
native.fps_find_process.restype = win.UINT
native.fps_find_game_process.argtypes = [win.LPCWSTR, win.UINT]
native.fps_find_game_process.restype = win.UINT
native.fps_read.argtypes = [ctypes.POINTER(Sample)]
assert native.fps_start(0) == 87
assert native.fps_start(os.getpid()) == 87
kernel = ctypes.WinDLL("kernel32", use_last_error=True)
kernel.OpenProcess.argtypes = [win.DWORD, win.BOOL, win.DWORD]
kernel.OpenProcess.restype = win.HANDLE
protected = kernel.OpenProcess(0x100000 | 0x1000, False, 4)  # Same limited query/synchronize access as the collector.
process_error = ctypes.get_last_error() if not protected else 0
if not protected:
    assert native.fps_start(4) == process_error, "The original OpenProcess error was overwritten"
else:
    kernel.CloseHandle.argtypes = [win.HANDLE]
    kernel.CloseHandle(protected)
assert native.fps_find_process("fps-overlay-nonexistent.exe") == 0
assert native.fps_find_process("STEAM.EXE") == 0
assert native.fps_find_game_process("C:\\", 0) == 0
assert native.fps_find_game_process("relative", 0) == 0
assert native.fps_find_game_process("C:\\fps-overlay-nonexistent", 0) == 0
result = native.fps_start(os.getppid())
sample = Sample()
native.fps_read(ctypes.byref(sample))
native.fps_stop()
assert result in (0, 5), f"Unexpected ETW start error: {result}"
if result == 5:
    assert sample.status == 4 and sample.error == 5
for _ in range(10):
    native.fps_stop()
    native.fps_read(ctypes.byref(sample))
    assert sample.status == 0
print(json.dumps({"abi_bytes": ctypes.sizeof(Sample), "invalid_pid": "passed", "process_filter": "passed",
                  "open_process_error": process_error,
                  "stop_idempotence": "passed", "etw_start_result": result,
                  "architecture": "x64", "imports": imports, "alternate_unicode_install": relocation,
                  "independent_collectors": independent,
                  "real_game_fps_tested": False}))
