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
if (Test-Path $PidFile) {
  $procId = [int](Get-Content $PidFile)
  $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if ($proc) {
    Write-Warning "Process $procId still running; ending it. Interrupted jobs are recovered (and publishing reconciled) on the next start."
    Stop-Process -Id $procId -Force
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
