<#
.SYNOPSIS  Double-click instead of PowerShell: puts an "AI PopUp" shortcut on the Desktop and in the Start menu.
           It opens the dashboard signed in, and starts the app first if it is not running (start.ps1, hidden).
           Pin it from the Start menu: right-click -> Pin to taskbar. Remove: scripts\uninstall-shortcut.ps1
           Why a shortcut and not a bookmark: the sign-in key is new on every start (security), so a saved link
           stops working; the shortcut always asks the running app for the current one.
#>
. "$PSScriptRoot\common.ps1"
$icon = Join-Path $Root 'assets\app.ico'
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\start.ps1`" -AppWindow"
$places = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))
$shell = New-Object -ComObject WScript.Shell
foreach ($dir in $places) {
  $path = Join-Path $dir 'AI PopUp.lnk'
  $link = $shell.CreateShortcut($path)
  $link.TargetPath = $ps
  $link.Arguments = $arguments
  $link.WorkingDirectory = $Root
  $link.WindowStyle = 7                                   # minimised: no console window in the way
  if (Test-Path $icon) { $link.IconLocation = "$icon,0" }
  $link.Description = 'Open the AI PopUp dashboard (AI Social Manager)'
  $link.Save()
  Write-Host "Shortcut ready: $path" -ForegroundColor Green
}
Write-Host 'Double-click "AI PopUp" on the Desktop (or find it in Start). To pin it: Start -> right-click "AI PopUp" -> Pin to taskbar.'
