<#
.SYNOPSIS  Removes the "AI PopUp" shortcuts made by install-shortcut.ps1 (Desktop and Start menu). The app is not touched.
#>
. "$PSScriptRoot\common.ps1"
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  $path = Join-Path $dir 'AI PopUp.lnk'
  if (Test-Path $path) {
    Remove-Item -LiteralPath $path
    Write-Host "Removed: $path"
  }
}
