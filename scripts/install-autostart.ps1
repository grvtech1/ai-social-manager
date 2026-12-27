<#
.SYNOPSIS  Optional: start the app automatically when you log in to Windows (Task Scheduler, current user only).
           The PC must still be awake at publish times - see docs\OPERATIONS.md (power settings).
#>
. "$PSScriptRoot\common.ps1"
$taskName = 'AI Social Manager'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\start.ps1`" -NoBrowser"
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
# Watchdog: every 10 minutes start.ps1 runs again. It does nothing while the app is running and
# starts it again after a crash (the crash log is kept, see start.ps1).
$every10 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(10) -RepetitionInterval (New-TimeSpan -Minutes 10)
# Priority 4 = that of a program he starts himself. The default of a task (7) puts the app behind everything else in the processor, on the
# disk and in memory: with the laptop busy one answer took up to 19 s. Its heavy work goes behind by itself (src/core/priority.js).
$settings = New-ScheduledTaskSettingsSet -Priority 4 -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($atLogon, $every10) -Settings $settings -Description 'Starts the local AI Social Manager at logon, and again within 10 minutes if it stops' -Force | Out-Null
Write-Host "Installed scheduled task '$taskName' (runs at logon for $env:USERNAME, and restarts the app within 10 minutes if it stops)."
Write-Host 'To stop the app for longer than 10 minutes, remove the task first: scripts\uninstall-autostart.ps1'
