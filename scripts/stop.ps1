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
Write-Host 'Stopped.'
