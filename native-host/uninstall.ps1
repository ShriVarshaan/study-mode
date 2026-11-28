# Removes the Study Mode lock helper. Run from an elevated PowerShell.
# Refuses while a study session is still running.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error 'Run this script from PowerShell opened with "Run as administrator".'
}

$state = Get-LockState
if ($state -and $state.end -gt (Get-NowMs)) {
  $when = [DateTimeOffset]::FromUnixTimeMilliseconds($state.end).LocalDateTime
  Write-Error "A study session is running until $when. Try again after it ends."
}

$result = Invoke-Unlock
if (-not $result.ok) { Write-Error $result.error }
Unregister-UnlockTask

Remove-Item -Force -ErrorAction SilentlyContinue -Path 'HKLM:\SOFTWARE\Google\Chrome\NativeMessagingHosts\com.studymode.lock'
$policyKey = 'HKLM:\SOFTWARE\Policies\Google\Chrome\URLBlocklist'
if ((Test-Path $policyKey) -and -not (Get-Item $policyKey).GetValueNames()) { Remove-Item -Force $policyKey }
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue -Path (Join-Path $env:ProgramData 'StudyMode')

$dest = Join-Path $env:ProgramFiles 'StudyMode'
Write-Host "Removed. You can now delete $dest."
