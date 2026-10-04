<#
.SYNOPSIS  Optional: start the app automatically when you log in to Windows (Task Scheduler, current user only).
           The PC must still be awake at publish times - see docs\OPERATIONS.md (power settings).
#>
. "$PSScriptRoot\common.ps1"
$taskName = 'AI Social Manager'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\start.ps1`" -NoBrowser"
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'Starts the local AI Social Manager at logon' -Force | Out-Null
Write-Host "Installed scheduled task '$taskName' (runs at logon for $env:USERNAME). Remove with scripts\uninstall-autostart.ps1"
