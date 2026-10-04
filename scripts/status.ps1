<#
.SYNOPSIS  Show whether the app is running, worker state, alerts, and items needing attention.
#>
. "$PSScriptRoot\common.ps1"
if (-not (Test-AppRunning)) { Write-Host "Not running. Start with scripts\start.ps1" -ForegroundColor Yellow; exit 1 }
$h = (Invoke-RestMethod "$BaseUrl/api/health").data
$o = (Invoke-AppGet "/api/overview").data
Write-Host "Running at $BaseUrl" -ForegroundColor Green
Write-Host "Worker: $(if ($h.worker.running) {'running'} else {'paused'})$(if ($h.worker.current) {" - $($h.worker.current.type)"})"
Write-Host "FFmpeg: $($h.ffmpeg)"
Write-Host "Mode: $($o.mode) | AI: $($o.ai.provider) | Voice: $($o.voice)"
Write-Host ("Spend today: `${0:N3} of `${1}" -f $o.spend.today, $o.budget.dailyUsd)
Write-Host "Review queue: $($o.reviewQueue.Count) | Upcoming posts: $($o.upcomingPosts.Count)"
if ($o.alerts.Count) { Write-Host 'Alerts:' -ForegroundColor Yellow; $o.alerts | ForEach-Object { Write-Host "  - $($_.text)" } }
