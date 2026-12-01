[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Apply,
    [string]$UserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
)
$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.LocalAccounts
$targetSid = [System.Security.Principal.SecurityIdentifier]::new($UserSid)
$groupSid = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-559')
$group = Get-LocalGroup -SID $groupSid
$isMember = @(Get-LocalGroupMember -Group $group | Where-Object { $_.SID -eq $targetSid }).Count -gt 0
$principal = [System.Security.Principal.WindowsPrincipal]::new([System.Security.Principal.WindowsIdentity]::GetCurrent())
$tokenHasAccess = $principal.IsInRole($groupSid)
if ($Apply -and -not $isMember) {
    if (-not $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run this script from an elevated 64-bit PowerShell to apply the change.'
    }
    if ($PSCmdlet.ShouldProcess($UserSid, 'Add to Performance Log Users (S-1-5-32-559)')) {
        Add-LocalGroupMember -SID $groupSid -Member $targetSid.Value
        $isMember = $true
    }
}
[pscustomobject]@{
    GroupSid = $groupSid.Value
    UserSid = $targetSid.Value
    IsGroupMember = $isMember
    CurrentTokenHasGroup = $tokenHasAccess
    SignOutRequired = $isMember -and -not $tokenHasAccess
    ChangeApplied = [bool]$Apply
} | ConvertTo-Json
# No Steam elevation, logoff, restart, driver or service installation is performed.
