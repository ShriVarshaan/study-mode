# Installs the Study Mode lock helper. Run once from an elevated PowerShell:
#   powershell -ExecutionPolicy Bypass -File .\native-host\install.ps1
#
# What it does (all local to this PC):
#   1. Copies the helper scripts to C:\Program Files\StudyMode
#   2. Registers the native messaging host com.studymode.lock for Chrome
#   3. Creates the Chrome URLBlocklist policy key and lets your Windows account edit it,
#      so the helper (which runs as you, not as admin) can block sites during a session
#   4. Creates C:\ProgramData\StudyMode for the lock state
param(
  # Windows account that uses Chrome. Defaults to whoever is signed in at the console.
  [string]$User
)
$ErrorActionPreference = 'Stop'

function Test-Account([string]$name) {
  if (-not $name) { return $false }
  try {
    (New-Object Security.Principal.NTAccount($name)).Translate([Security.Principal.SecurityIdentifier]) | Out-Null
    return $true
  } catch { return $false }
}

# Resolve the Chrome user before elevating, while we still know who ran the script.
if (-not $User) { $User = (Get-CimInstance Win32_ComputerSystem).UserName }
if (-not $User) { $User = "$env:USERDOMAIN\$env:USERNAME" }
if (-not (Test-Account $User)) {
  Write-Error "'$User' is not a Windows account on this PC. Run the script without -User, or pass e.g. -User `"$env:COMPUTERNAME\yourname`"."
}

# Not elevated? Relaunch this script as administrator (Windows shows a UAC prompt).
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Asking Windows for administrator rights...'
  Start-Process powershell.exe -Verb RunAs -ArgumentList @(
    '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-User', "`"$User`""
  )
  exit
}

Write-Host "Installing Study Mode helper for $User"

$src = $PSScriptRoot
$dest = Join-Path $env:ProgramFiles 'StudyMode'
New-Item -ItemType Directory -Force -Path $dest | Out-Null
foreach ($f in 'common.ps1', 'host.ps1', 'host.bat', 'unlock.ps1', 'uninstall.ps1') {
  Copy-Item -Force -Path (Join-Path $src $f) -Destination (Join-Path $dest $f)
}

# Host manifest with an absolute path to host.bat
$manifest = Get-Content -Raw (Join-Path $src 'com.studymode.lock.json') | ConvertFrom-Json
$manifest.path = Join-Path $dest 'host.bat'
$manifestPath = Join-Path $dest 'com.studymode.lock.json'
($manifest | ConvertTo-Json -Depth 5) | Set-Content -Path $manifestPath -Encoding ASCII

$hostKey = 'HKLM:\SOFTWARE\Google\Chrome\NativeMessagingHosts\com.studymode.lock'
New-Item -Force -Path $hostKey | Out-Null
Set-Item -Path $hostKey -Value $manifestPath

# Policy key the helper writes to during a session
$policyKey = 'HKLM:\SOFTWARE\Policies\Google\Chrome\URLBlocklist'
if (-not (Test-Path $policyKey)) { New-Item -Force -Path $policyKey | Out-Null }
$acl = Get-Acl -Path $policyKey
$rule = New-Object Security.AccessControl.RegistryAccessRule($User, 'FullControl', 'ContainerInherit', 'None', 'Allow')
$acl.AddAccessRule($rule)
Set-Acl -Path $policyKey -AclObject $acl

# State folder the helper can write to
$stateDir = Join-Path $env:ProgramData 'StudyMode'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$dacl = Get-Acl -Path $stateDir
$frule = New-Object Security.AccessControl.FileSystemAccessRule($User, 'Modify', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$dacl.AddAccessRule($frule)
Set-Acl -Path $stateDir -AclObject $dacl

Write-Host ''
Write-Host 'Done. Restart Chrome, then open the Study Mode popup: the "install helper" warning should be gone.'
