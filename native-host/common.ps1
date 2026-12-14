# Shared logic for the Study Mode lock helper. Dot-sourced by host.ps1, unlock.ps1 and uninstall.ps1.
# Everything stays on this machine: a registry policy key, a state file and a scheduled task.

$ErrorActionPreference = 'Stop'

$Script:PolicyKey   = 'HKLM:\SOFTWARE\Policies\Google\Chrome\URLBlocklist'
$Script:StateDir    = Join-Path $env:ProgramData 'StudyMode'
$Script:StateFile   = Join-Path $Script:StateDir 'lock.json'
$Script:TaskName    = 'StudyMode Unlock'
$Script:InstallDir  = $PSScriptRoot
# Pages blocked during a session on top of the user's sites, so the extension can't be switched off.
$Script:AlwaysBlock = @('chrome://extensions', 'chrome://extensions/*')
$Script:MaxLockMs   = (24 * 60 + 5) * 60 * 1000

function Get-NowMs { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

function Test-Domain([string]$s) {
  return $s -match '^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
}

function Get-LockState {
  if (-not (Test-Path $Script:StateFile)) { return $null }
  try {
    $s = Get-Content -Raw -Path $Script:StateFile | ConvertFrom-Json
    return [pscustomobject]@{ end = [int64]$s.end; sites = @($s.sites) }
  } catch { return $null }
}

function Save-LockState($state) {
  if (-not (Test-Path $Script:StateDir)) { New-Item -ItemType Directory -Path $Script:StateDir | Out-Null }
  ($state | ConvertTo-Json -Compress) | Set-Content -Path $Script:StateFile -Encoding UTF8
}

# URLBlocklist is a list policy: values named "1", "2", ... Rewrite it as foreign entries + ours,
# leaving any entries that weren't added by Study Mode alone.
function Set-BlocklistEntries([string[]]$ours, [string[]]$previouslyOurs) {
  if (-not (Test-Path $Script:PolicyKey)) { throw "Policy key missing. Run install.ps1 as administrator." }
  $key = Get-Item -Path $Script:PolicyKey
  $existing = @()
  foreach ($name in $key.GetValueNames()) { $existing += [string]$key.GetValue($name) }
  $mine = @($previouslyOurs) + $Script:AlwaysBlock
  $foreign = @($existing | Where-Object { $_ -and ($mine -notcontains $_) })
  foreach ($name in $key.GetValueNames()) { Remove-ItemProperty -Path $Script:PolicyKey -Name $name }
  $i = 1
  foreach ($entry in (@($foreign) + @($ours) | Select-Object -Unique)) {
    New-ItemProperty -Path $Script:PolicyKey -Name ([string]$i) -Value $entry -PropertyType String | Out-Null
    $i++
  }
}

# Chrome doesn't watch the policy registry keys. It reloads policy when Windows signals a Group Policy
# refresh, and otherwise only every 15 minutes, so without this a lifted block stays in force (and a new
# one takes a while to start). Ask Windows to refresh policy, which makes Chrome re-read it now.
function Request-PolicyRefresh {
  try {
    if (-not ('StudyMode.GroupPolicy' -as [type])) {
      Add-Type -Namespace StudyMode -Name GroupPolicy -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("userenv.dll", SetLastError = true)]
public static extern bool RefreshPolicyEx(bool bMachine, uint dwOptions);
'@
    }
    # User refresh is always allowed and wakes Chrome's loader, which re-reads machine policy too.
    [void][StudyMode.GroupPolicy]::RefreshPolicyEx($false, 1)  # 1 = RP_FORCE
    [void][StudyMode.GroupPolicy]::RefreshPolicyEx($true, 1)
  } catch { }
}

function Register-UnlockTask([int64]$endMs) {
  $at = [DateTimeOffset]::FromUnixTimeMilliseconds($endMs + 5000).LocalDateTime
  $script = Join-Path $Script:InstallDir 'unlock.ps1'
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
  # Once at the end time (run on wake if the PC slept through it), plus at every logon and every
  # unlock of the Windows lock screen, so opening the laptop after the end time lifts the block.
  # unlock.ps1 does nothing before the end time.
  $user = "$env:USERDOMAIN\$env:USERNAME"
  $unlockClass = Get-CimClass -Namespace 'Root/Microsoft/Windows/TaskScheduler' -ClassName 'MSFT_TaskSessionStateChangeTrigger'
  $onUnlock = New-CimInstance -CimClass $unlockClass -ClientOnly -Property @{ StateChange = 8; UserId = $user }  # 8 = session unlock
  $triggers = @((New-ScheduledTaskTrigger -Once -At $at), (New-ScheduledTaskTrigger -AtLogOn -User $user), $onUnlock)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $Script:TaskName -Action $action -Trigger $triggers -Settings $settings -Force | Out-Null
}

function Unregister-UnlockTask {
  if (Get-ScheduledTask -TaskName $Script:TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $Script:TaskName -Confirm:$false
  }
}

# Lock (or extend) a session. A lock can only grow: later end, more sites.
function Invoke-Lock([int64]$endMs, [string[]]$sites) {
  $now = Get-NowMs
  if ($endMs -le $now) { return @{ ok = $false; error = 'End time is in the past.' } }
  if ($endMs - $now -gt $Script:MaxLockMs) { return @{ ok = $false; error = 'Sessions are limited to 24 hours.' } }
  $clean = @($sites | ForEach-Object { "$_".ToLower().Trim() } | Where-Object { Test-Domain $_ } | Select-Object -Unique)
  if ($clean.Count -eq 0) { return @{ ok = $false; error = 'No valid sites to block.' } }

  $prev = Get-LockState
  $prevSites = @()
  if ($prev -and $prev.end -gt $now) {
    $prevSites = $prev.sites
    $endMs = [Math]::Max($endMs, $prev.end)
    $clean = @($clean + $prev.sites | Select-Object -Unique)
  } elseif ($prev) { $prevSites = $prev.sites }

  Set-BlocklistEntries -ours (@($clean) + $Script:AlwaysBlock) -previouslyOurs $prevSites
  Save-LockState @{ end = $endMs; sites = $clean }
  Register-UnlockTask $endMs
  Request-PolicyRefresh
  return @{ ok = $true; locked = $true; end = $endMs; sites = $clean }
}

# Remove the lock, but only once the session is over.
function Invoke-Unlock {
  $state = Get-LockState
  if (-not $state) { Unregister-UnlockTask; return @{ ok = $true; locked = $false } }
  if ((Get-NowMs) -lt $state.end) {
    return @{ ok = $false; locked = $true; end = $state.end; error = 'The session has not ended yet.' }
  }
  Set-BlocklistEntries -ours @() -previouslyOurs $state.sites
  Remove-Item -Path $Script:StateFile -Force
  Unregister-UnlockTask
  Request-PolicyRefresh
  return @{ ok = $true; locked = $false }
}

function Get-LockStatus {
  $state = Get-LockState
  $locked = [bool]($state -and $state.end -gt (Get-NowMs))
  $result = @{ ok = $true; installed = $true; locked = $locked; version = '1.0.0' }
  if ($state) { $result.end = $state.end }
  return $result
}
