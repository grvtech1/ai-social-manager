<#
.SYNOPSIS  Restore a backup. Stops the app, applies the restore (current DB kept as app.db.pre-restore-*), restarts.
.PARAMETER Name  Backup file name in data\backups (omit to list backups).
#>
param([string]$Name)
. "$PSScriptRoot\common.ps1"
Set-Location $Root
$backups = Join-Path $DataDir 'backups'
if (-not $Name) {
  Write-Host 'Available backups:'
  Get-ChildItem $backups -Filter 'backup-*.tar.gz' | Sort-Object Name -Descending | ForEach-Object { Write-Host "  $($_.Name)  ($([math]::Round($_.Length/1MB,1)) MB)" }
  Write-Host 'Run: scripts\restore.ps1 -Name <file>'
  exit 0
}
$wasRunning = Test-AppRunning
if ($wasRunning) { & "$PSScriptRoot\stop.ps1" }
& (Get-NodeExe) --disable-warning=ExperimentalWarning scripts/ops.mjs restore $Name
if ($LASTEXITCODE -ne 0) { throw 'Restore failed' }
Write-Host 'Restore staged; it is applied as the app starts.'
& "$PSScriptRoot\start.ps1" -NoBrowser:(-not $wasRunning)
