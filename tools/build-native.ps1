$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try {
    node tools/vendor-presentmon.mjs
    if ($LASTEXITCODE -ne 0) { throw 'PresentMon source preparation failed' }
    $cmakeCommand = Get-Command cmake -ErrorAction SilentlyContinue
    if ($cmakeCommand) { $cmakePath = $cmakeCommand.Source }
    else {
        $vswherePath = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
        if (-not (Test-Path -LiteralPath $vswherePath)) { throw 'Install Visual Studio C++ Build Tools and CMake' }
        $installationPath = & $vswherePath -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        $cmakePath = Join-Path $installationPath 'Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe'
        if (-not (Test-Path -LiteralPath $cmakePath)) { throw 'CMake is missing from Visual Studio Build Tools' }
    }
    & $cmakePath -S native -B build/native -A x64
    if ($LASTEXITCODE -ne 0) { throw 'CMake configuration failed' }
    & $cmakePath --build build/native --config Release --parallel 4
    if ($LASTEXITCODE -ne 0) { throw 'Native collector build failed' }
    $nativeLibrary = Join-Path $projectRoot 'assets\fps-native.dll'
    if (-not (Test-Path -LiteralPath $nativeLibrary)) { throw 'Native collector output is missing' }
    # The runtime must remain self-contained for users without Visual Studio.
    $generatedProject = Get-Content -LiteralPath (Join-Path $projectRoot 'build\native\fps-native.vcxproj') -Raw
    if ($generatedProject -notmatch '<RuntimeLibrary>MultiThreaded</RuntimeLibrary>' -or
        $generatedProject -match '<RuntimeLibrary>MultiThreaded(?:Debug)?DLL</RuntimeLibrary>') {
        throw 'Native collector must use the static MSVC runtime (/MT)'
    }
    node tools/catalog-assets.mjs --write
    if ($LASTEXITCODE -ne 0) { throw 'Catalog asset preparation failed' }
} finally { Pop-Location }
