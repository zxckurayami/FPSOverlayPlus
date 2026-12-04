[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Apply,
    [string]$UserSid
)
$ErrorActionPreference = 'Stop'
$executorIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $UserSid) {
    if ($Apply) { throw 'Specify -UserSid captured before elevation; the elevated account can be a different user.' }
    $UserSid = $executorIdentity.User.Value
}
$modulePath = [Environment]::SystemDirectory + '\WindowsPowerShell\v1.0\Modules\Microsoft.PowerShell.LocalAccounts'
Import-Module $modulePath
$targetSid = [System.Security.Principal.SecurityIdentifier]::new($UserSid)
$groupSid = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-559')
$group = Get-LocalGroup -SID $groupSid
$isMember = @(Get-LocalGroupMember -Group $group | Where-Object { $_.SID -eq $targetSid }).Count -gt 0
$principal = [System.Security.Principal.WindowsPrincipal]::new($executorIdentity)
$tokenHasAccess = $principal.IsInRole($groupSid)
$sameUser = $executorIdentity.User.Value -eq $targetSid.Value
$changeApplied = $false
if ($Apply -and -not $isMember) {
    if ($PSCmdlet.ShouldProcess($UserSid, 'Add to Performance Log Users (S-1-5-32-559)')) {
        if (-not $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
            throw 'Run this script from an elevated 64-bit PowerShell to apply the change.'
        }
        Add-LocalGroupMember -SID $groupSid -Member $targetSid.Value
        $changeApplied = $true
        $isMember = $true
    }
}
[pscustomobject]@{
    GroupSid = $groupSid.Value
    UserSid = $targetSid.Value
    IsGroupMember = $isMember
    ExecutorUserSid = $executorIdentity.User.Value
    ExecutorTokenHasGroup = $tokenHasAccess
    CurrentTokenHasGroup = $(if ($sameUser) { $tokenHasAccess } else { $null })
    SignOutRequired = $(if ($sameUser) { $isMember -and -not $tokenHasAccess } else { $null })
    ChangeApplied = $changeApplied
} | ConvertTo-Json
# No Steam elevation, logoff, restart, driver or service installation is performed.
