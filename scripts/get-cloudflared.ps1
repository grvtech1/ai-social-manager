<#
.SYNOPSIS
  One-time: gets the free Cloudflare tunnel helper (cloudflared) that hands Instagram the pictures of an image post.
.DESCRIPTION
  Instagram's API takes carousel pictures only from a public https link. When you press Publish, the app opens a
  Cloudflare "quick tunnel" (a random https://....trycloudflare.com address, no account, free) pointed ONLY at the
  share port, lets Instagram fetch the approved pictures, and closes it again. This script downloads one pinned
  cloudflared release from GitHub into data\tools\cloudflared\ and keeps it only if its SHA-256 matches the value
  below (the app checks the same value again before every start; src/publishing/quick-tunnel.js). Safe to run again.
#>
. "$PSScriptRoot\common.ps1"
$Version = '2026.9.1'
$Sha256 = '2837888CC0F5D58F15B6DC478376DE90B4D3BA5241C7947455D1E0A0DF429712'
$Url = "https://github.com/cloudflare/cloudflared/releases/download/$Version/cloudflared-windows-amd64.exe"
$Dir = Join-Path $DataDir 'tools\cloudflared'
$Exe = Join-Path $Dir 'cloudflared.exe'
$Part = "$Exe.part"

New-Item -ItemType Directory -Force $Dir | Out-Null
if ((Test-Path $Exe) -and ((Get-FileHash $Exe -Algorithm SHA256).Hash -eq $Sha256)) {
  Write-Host "cloudflared $Version is already in place: $Exe"
  exit 0
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
Write-Host "Downloading cloudflared $Version from GitHub (about 55 MB)..."
Invoke-WebRequest -Uri $Url -OutFile $Part -UseBasicParsing -TimeoutSec 600

$hash = (Get-FileHash $Part -Algorithm SHA256).Hash
if ($hash -ne $Sha256) {
  Remove-Item $Part -Force
  throw "The download does not match the pinned checksum (got $hash). Nothing was kept."
}
# The pinned SHA-256 above is the check that matters; the code signature is only shown for information.
$sig = Get-AuthenticodeSignature $Part
$signer = if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { 'none' }
Write-Host "Checksum OK. Windows signature: $($sig.Status) (signer: $signer)"
Move-Item -Force $Part $Exe
if ((Get-FileHash $Exe -Algorithm SHA256).Hash -ne $Sha256) {
  Remove-Item $Exe -Force
  throw 'The file changed while it was being put in place. Nothing was kept.'
}
Write-Host "cloudflared $Version ready: $Exe" -ForegroundColor Green
Write-Host 'Image posts can now be published to Instagram from the Posts page.'
