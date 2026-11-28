# Run by the "StudyMode Unlock" scheduled task. Lifts the Chrome policy once the session is over,
# even if the extension was removed. Does nothing before the end time.
. (Join-Path $PSScriptRoot 'common.ps1')
$result = Invoke-Unlock
if (-not $result.ok) { Write-Output $result.error }
