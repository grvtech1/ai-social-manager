. "$PSScriptRoot\common.ps1"
$taskName = 'AI Social Manager'
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Host "Removed scheduled task '$taskName'."
} else {
  Write-Host 'No autostart task installed.'
}
