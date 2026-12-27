<#
.SYNOPSIS  Start the app in the background (dashboard + worker + scheduler) and open the dashboard.
.PARAMETER NoBrowser  Do not open the browser (used by the logon task).
.PARAMETER AppWindow  Open the dashboard in its own window (Edge app mode: no tabs or address bar), like a desktop app.
.PARAMETER Ui  Which interface the opened browser gets: 2 (default), 3 = the new screens, 1 = the classic pages. It is set with the sign-in link, so the
               shortcut opens the same interface every time, even in a browser that has no choice stored yet. A browser in which you chose the
               new screens keeps them.
#>
param([switch]$NoBrowser, [switch]$AppWindow, [ValidateSet(1, 2, 3)][int]$Ui = 2)
. "$PSScriptRoot\common.ps1"
Set-Location $Root
# The "AI PopUp" shortcut runs this script hidden (no console): a failure shows a message box instead of nothing.
trap {
  if ($AppWindow) {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show("AI PopUp could not start.`n`n$($_.Exception.Message)", 'AI PopUp', 'OK', 'Error')
  }
  break
}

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
  $deadline = (Get-Date).AddSeconds(90) # as long as deploy.ps1 waits: on a busy laptop a start has taken 70 s
  while (-not (Test-AppRunning)) {
    if ($p.HasExited) { throw "The app exited during start-up. See $logDir\stderr.log`n$((Get-Content (Join-Path $logDir 'stderr.log') -Tail 20) -join "`n")" }
    if ((Get-Date) -gt $deadline) { throw "No response after 90 s. See $logDir\stderr.log" }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "Started (pid $($p.Id)) at $BaseUrl" -ForegroundColor Green
  Write-Host 'Scheduled work only runs while this process is running and the PC is awake.'
}
# The launch link signs this browser in (HttpOnly cookie); the key never leaves this PC.
if (-not $NoBrowser) {
  $launch = "$BaseUrl/launch?k=$(Get-SessionKey)&ui=$Ui"
  $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($AppWindow -and $edge) { Start-Process -FilePath $edge -ArgumentList "--app=$launch" } else { Start-Process $launch }
}
