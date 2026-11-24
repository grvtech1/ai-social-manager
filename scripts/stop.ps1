<#
.SYNOPSIS  Stop the app gracefully (finishes or parks the current job). Falls back to ending the process.
#>
. "$PSScriptRoot\common.ps1"
if (Test-AppRunning) {
  try {
    Invoke-AppPost '/api/ops/shutdown' | Out-Null
    $deadline = (Get-Date).AddSeconds(35)
    while ((Test-AppRunning) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
  } catch { Write-Warning "Graceful stop failed: $($_.Exception.Message)" }
}
# A graceful exit makes the app delete its own PID file: it can vanish between the check and the read (deploy 25 Nov: this threw, the deploy stopped with the app already down), so read it once and tolerate a missing file.
$pidItem = Get-Item $PidFile -ErrorAction SilentlyContinue
if ($pidItem) {
  $procId = 0
  [void][int]::TryParse(((Get-Content $PidFile -Raw -ErrorAction SilentlyContinue) -as [string]).Trim(), [ref]$procId)
  $proc = if ($procId -gt 0) { Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue } else { $null }
  # The app writes its PID file after it starts, so its process is never younger than the file: a node server.js that
  # started later (a recycled PID, another app, another worktree) is left alone.
  $pidWritten = $pidItem.LastWriteTime.AddSeconds(5)
  $ours = $proc -and $proc.Name -eq 'node.exe' -and ($proc.CommandLine -like '*server.js*') -and $proc.CreationDate -and ($proc.CreationDate -le $pidWritten)
  if ($ours) {
    Write-Warning "Process $procId still running; ending it. Interrupted jobs are recovered (and publishing reconciled) on the next start."
    Stop-Process -Id $procId -Force
  } elseif ($proc) {
    Write-Host "PID $procId is not this app ($($proc.Name)); leaving it alone."
  }
  Remove-Item $PidFile -ErrorAction SilentlyContinue
}
# A temporary Instagram link (cloudflared) that a forced stop left running: ended only if that PID really is
# cloudflared running this app's quick tunnel to the share port (a PID in a file may since be another program).
$TunnelPidFile = Join-Path $DataDir 'tunnel.pid'
$SharePort = if ($env:ASM_SHARE_PORT) { [int]$env:ASM_SHARE_PORT } else { $Port + 1 }
if (Test-Path $TunnelPidFile) {
  $tunnelId = 0
  [void][int]::TryParse(((Get-Content $TunnelPidFile -Raw) -as [string]).Trim(), [ref]$tunnelId)
  $tunnel = if ($tunnelId -gt 0) { Get-CimInstance Win32_Process -Filter "ProcessId=$tunnelId" -ErrorAction SilentlyContinue } else { $null }
  $ours = $tunnel -and $tunnel.Name -eq 'cloudflared.exe' -and (" $($tunnel.CommandLine) " -like "* --url http://127.0.0.1:$SharePort *")
  if ($ours) {
    Write-Warning "Closing the temporary Instagram link left open (cloudflared $tunnelId)."
    Stop-Process -Id $tunnelId -Force
  }
  Remove-Item $TunnelPidFile -ErrorAction SilentlyContinue
}
Write-Host 'Stopped.'
