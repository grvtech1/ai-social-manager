<#
.SYNOPSIS  Create a backup (database snapshot + uploads) in data\backups. Works whether or not the app is running.
#>
. "$PSScriptRoot\common.ps1"
Set-Location $Root
if (Test-AppRunning) {
  $r = (Invoke-AppPost '/api/ops/backup').data
  Write-Host "Backup written: $($r.file)"
} else {
  & (Get-NodeExe) --disable-warning=ExperimentalWarning scripts/ops.mjs backup
}
