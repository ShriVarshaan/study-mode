# Chrome native messaging host for Study Mode.
# Chrome sends one length-prefixed JSON message on stdin; we reply with one on stdout and exit.
. (Join-Path $PSScriptRoot 'common.ps1')

$stdin  = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

function Read-Exact([int]$count) {
  $buf = New-Object byte[] $count
  $read = 0
  while ($read -lt $count) {
    $n = $stdin.Read($buf, $read, $count - $read)
    if ($n -le 0) { return $null }
    $read += $n
  }
  return $buf
}

function Read-Message {
  $lenBytes = Read-Exact 4
  if (-not $lenBytes) { return $null }
  $len = [BitConverter]::ToInt32($lenBytes, 0)
  if ($len -le 0 -or $len -gt 1MB) { return $null }
  $body = Read-Exact $len
  return [Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json
}

function Write-Message($obj) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 5))
  $stdout.Write([BitConverter]::GetBytes([int32]$bytes.Length), 0, 4)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}

try {
  $msg = Read-Message
  if (-not $msg) { exit 0 }
  switch ($msg.cmd) {
    'ping'   { $reply = Get-LockStatus }
    'status' { $reply = Get-LockStatus }
    'lock'   { $reply = Invoke-Lock -endMs ([int64]$msg.end) -sites @($msg.sites) }
    'unlock' { $reply = Invoke-Unlock }
    default  { $reply = @{ ok = $false; error = "Unknown command: $($msg.cmd)" } }
  }
} catch {
  $reply = @{ ok = $false; error = $_.Exception.Message }
}
Write-Message $reply
