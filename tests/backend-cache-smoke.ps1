[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$sourceDll = Join-Path $projectRoot 'assets\fps-native.dll'
$expectedHash = (Get-FileHash -LiteralPath $sourceDll -Algorithm SHA256).Hash
$cacheRoot = [System.IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'FPSOverlayPlus\cache'))
$cachePrefix = $cacheRoot.TrimEnd('\') + '\'
$verified = @(
    Get-Process -Name 'millennium.luavm64' -ErrorAction Stop | ForEach-Object {
        $_.Modules | Where-Object {
            $_.ModuleName -like 'fps-native-*.dll' -and
            $_.FileName.StartsWith($cachePrefix, [StringComparison]::OrdinalIgnoreCase)
        } | ForEach-Object {
            if ((Get-FileHash -LiteralPath $_.FileName -Algorithm SHA256).Hash -eq $expectedHash) { $_.ModuleName }
        }
    }
)
if ($verified.Count -eq 0) {
    throw 'No matching collector is loaded from the user cache. Install the current plugin and enable FPS in a running Steam game first.'
}
[pscustomobject]@{
    UserCache = 'verified in the actual Millennium Lua backend'
    ExactAssetBytes = $true
    MatchingLoadedCollectors = $verified.Count
} | ConvertTo-Json
