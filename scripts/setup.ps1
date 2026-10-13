<#
.SYNOPSIS
  One-time (and repeatable) setup: checks Node 24, installs npm packages, checks/installs FFmpeg,
  creates the data folder and runs a self-test. Safe to run again.
.PARAMETER InstallFfmpeg
  Install FFmpeg (Gyan essentials build, ~300 MB) with winget if it is missing, without asking.
#>
param([switch]$InstallFfmpeg)
. "$PSScriptRoot\common.ps1"
Set-Location $Root
Write-Host '== AI Social Manager setup ==' -ForegroundColor Cyan

$node = Get-NodeExe
$major = [int]((& $node -v).TrimStart('v').Split('.')[0])
if ($major -ne 24) { throw "Node 24.x is required (found $(& $node -v)). Install: winget install OpenJS.NodeJS" }
Write-Host "Node $(& $node -v) OK"

$free = [math]::Round((Get-PSDrive ($Root.Substring(0,1))).Free / 1GB, 1)
Write-Host "Free disk on $($Root.Substring(0,1)): $free GB"
if ($free -lt 2) { Write-Warning 'Less than 2 GB free. Each rendered video is ~5-25 MB; exports copy the video again.' }

Write-Host 'Installing npm packages...'
if (Test-Path (Join-Path $Root 'package-lock.json')) { npm ci --no-audit --no-fund } else { npm install --no-audit --no-fund }
if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }

$ff = & $node --input-type=module -e "import('./src/media/ffmpeg.js').then(m => console.log(m.ffmpegVersion() ?? ''))"
if (-not $ff) {
  Write-Warning 'FFmpeg was not found.'
  $ok = $InstallFfmpeg -or ((Read-Host 'Install FFmpeg essentials (~300 MB) with winget now? [y/N]') -match '^[yY]')
  if ($ok) {
    winget install --id Gyan.FFmpeg.Essentials --source winget --scope user --silent --accept-package-agreements --accept-source-agreements
    $ff = & $node --input-type=module -e "import('./src/media/ffmpeg.js').then(m => console.log(m.ffmpegVersion() ?? ''))"
  }
  if (-not $ff) { throw 'FFmpeg is required for rendering. Install it, or set ASM_FFMPEG and ASM_FFPROBE to the exe paths.' }
}
Write-Host "FFmpeg OK: $ff"

Write-Host 'Running self-test...'
& $node --disable-warning=ExperimentalWarning scripts/selftest.mjs
if ($LASTEXITCODE -ne 0) { throw 'Self-test failed - see the messages above.' }
Write-Host ''
Write-Host 'Setup complete.' -ForegroundColor Green
Write-Host '  Start:          scripts\start.ps1'
Write-Host '  Shortcut:       scripts\install-shortcut.ps1   (optional: double-click "AI PopUp" instead)'
Write-Host '  Sample videos:  npm run samples   (renders 3 sample packages, ~2-4 minutes)'
Write-Host "  Dashboard:      $BaseUrl"
