<#
.SYNOPSIS  Start the app in the background (dashboard + worker + scheduler) and open the dashboard.
.PARAMETER NoBrowser  Do not open the browser (used by the logon task).
#>
param([switch]$NoBrowser)
. "$PSScriptRoot\common.ps1"
Set-Location $Root

if (Test-AppRunning) {
  Write-Host "Already running at $BaseUrl"
} else {
  $node = Get-NodeExe
  $logDir = Join-Path $DataDir 'logs'
  New-Item -ItemType Directory -Force $logDir | Out-Null
  # Keep the previous runs' output (the log of a crash must survive the restart after it): newest 5.
  foreach ($name in 'stdout', 'stderr') {
    $log = Join-Path $logDir "$name.log"
    if (Test-Path $log) { Move-Item $log (Join-Path $logDir ("$name-" + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '.log')) -Force }
    Get-ChildItem $logDir -Filter "$name-*.log" | Sort-Object Name -Descending | Select-Object -Skip 5 | Remove-Item -Force
  }
  $p = Start-Process -FilePath $node -ArgumentList '--disable-warning=ExperimentalWarning', 'src/server.js' -WorkingDirectory $Root -WindowStyle Hidden `
       -RedirectStandardOutput (Join-Path $logDir 'stdout.log') -RedirectStandardError (Join-Path $logDir 'stderr.log') -PassThru
  $deadline = (Get-Date).AddSeconds(30)
  while (-not (Test-AppRunning)) {
    if ($p.HasExited) { Write-Error "The app exited during start-up. See $logDir\stderr.log"; Get-Content (Join-Path $logDir 'stderr.log') -Tail 20; exit 1 }
    if ((Get-Date) -gt $deadline) { Write-Error "No response after 30 s. See $logDir\stderr.log"; exit 1 }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "Started (pid $($p.Id)) at $BaseUrl" -ForegroundColor Green
  Write-Host 'Scheduled work only runs while this process is running and the PC is awake.'
}
# The launch link signs this browser in (HttpOnly cookie); the key never leaves this PC.
if (-not $NoBrowser) { Start-Process "$BaseUrl/launch?k=$(Get-SessionKey)" }
