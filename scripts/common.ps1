# Shared helpers for the PowerShell scripts (dot-sourced). Plain ASCII only (PowerShell 5.1).
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Port = if ($env:ASM_PORT) { [int]$env:ASM_PORT } else { 8787 }
$BaseUrl = "http://127.0.0.1:$Port"
$DataDir = if ($env:ASM_DATA_DIR) { $env:ASM_DATA_DIR } else { Join-Path $Root 'data' }
$PidFile = Join-Path $DataDir 'app.pid'
$SessionKeyFile = Join-Path $DataDir 'session.key'

function Test-AppRunning {
  try {
    $r = Invoke-RestMethod -Uri "$BaseUrl/api/health" -TimeoutSec 3
    return [bool]$r.ok
  } catch { return $false }
}

# The commit the running app was started from; $null when it does not say it (an older app) or does not answer.
function Get-AppCommit {
  try { return (Invoke-RestMethod -Uri "$BaseUrl/api/health" -TimeoutSec 3).data.commit } catch { return $null }
}

function Get-SessionKey {
  if (-not (Test-Path $SessionKeyFile)) { throw "No session key yet ($SessionKeyFile). Start the app once with scripts\start.ps1." }
  return (Get-Content $SessionKeyFile -Raw).Trim()
}

# PowerShell 5.1 ignores a Cookie header passed via -Headers, so use a cookie container.
function Get-AppSession {
  $s = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  $s.Cookies.Add((New-Object System.Net.Cookie("asm_session", (Get-SessionKey), "/", "127.0.0.1")))
  return $s
}

function Invoke-AppGet([string]$Path) {
  return Invoke-RestMethod -Uri "$BaseUrl$Path" -WebSession (Get-AppSession) -TimeoutSec 30
}

function Get-CsrfToken {
  $html = (Invoke-WebRequest -Uri "$BaseUrl/" -WebSession (Get-AppSession) -UseBasicParsing -TimeoutSec 5).Content
  if ($html -match 'name="csrf-token" content="([^"]+)"') { return $Matches[1] }
  throw 'Could not read the CSRF token from the dashboard.'
}

function Invoke-AppPost([string]$Path, $Body = $null) {
  $headers = @{ 'X-CSRF-Token' = (Get-CsrfToken) }
  $json = if ($null -ne $Body) { $Body | ConvertTo-Json -Depth 6 } else { '{}' }
  return Invoke-RestMethod -Method Post -Uri "$BaseUrl$Path" -Headers $headers -WebSession (Get-AppSession) -ContentType 'application/json' -Body $json -TimeoutSec 120
}

function Get-NodeExe {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js 24 is not installed. Install it with: winget install OpenJS.NodeJS' }
  return $node.Source
}
