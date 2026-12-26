<#
.SYNOPSIS  One-command deploy: stop app, snapshot DB, fast-forward main, restart, verify health.
.PARAMETER Branch  The branch whose commits are merged into main.
.PARAMETER Label   Snapshot label (default: branch name with non-alphanumerics replaced by '-').
.PARAMETER Force   Deploy even when a post is going out or is due within 60 minutes (scripts/deploy-window.mjs).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1 -Branch feat/my-feature
#>
param(
  [Parameter(Mandatory=$true)]  [string] $Branch,
  [Parameter(Mandatory=$false)] [string] $Label = '',
  [Parameter(Mandatory=$false)] [switch] $Force
)

$ErrorActionPreference = 'Stop'

# --- 1. Resolve root and set working directory --------------------------------
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

# Dot-source common helpers ($Port, $BaseUrl, Test-AppRunning, etc.)
. "$PSScriptRoot\common.ps1"

# --- 2. Pre-checks ------------------------------------------------------------

# Current branch must be main.
$currentBranch = git rev-parse --abbrev-ref HEAD 2>&1
if ($LASTEXITCODE -ne 0) {
  Write-Error "Could not read current branch: $currentBranch"
  exit 1
}
if ($currentBranch -ne 'main') {
  Write-Error "You are on branch '$currentBranch', not 'main'. Switch to main before deploying."
  exit 1
}

# Working tree must be clean (tracked files only).
$dirty = git status --porcelain --untracked-files=no 2>&1
if ($LASTEXITCODE -ne 0) {
  Write-Error "git status failed: $dirty"
  exit 1
}
if ($dirty) {
  Write-Error "Working tree is not clean. Commit or stash your changes before deploying:`n$dirty"
  exit 1
}

# Validate branch name format before touching git at all.
git check-ref-format --branch $Branch 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Error "Invalid branch name: '$Branch'. Provide a valid git ref name."
  exit 1
}

# Branch must exist (either local or as a remote-tracking ref).
git rev-parse --verify "refs/heads/$Branch" 2>&1 | Out-Null
$branchExists = ($LASTEXITCODE -eq 0)
if (-not $branchExists) {
  git rev-parse --verify "refs/remotes/origin/$Branch" 2>&1 | Out-Null
  $branchExists = ($LASTEXITCODE -eq 0)
}
if (-not $branchExists) {
  Write-Error "Branch '$Branch' does not exist locally or as origin/$Branch."
  exit 1
}

# Branch must be a fast-forward from main (main must be an ancestor of branch).
git merge-base --is-ancestor main $Branch 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Error "Branch '$Branch' is not a fast-forward from main (main is not an ancestor). Rebase first."
  exit 1
}

# Show what will go in.
Write-Host ""
Write-Host "=== Commits that will be merged into main ==="
git log --oneline "main..$Branch" --
if ($LASTEXITCODE -ne 0) {
  Write-Error "git log failed."
  exit 1
}
Write-Host "============================================="
Write-Host ""

$oldMainSha = git rev-parse --short main 2>&1
if ($LASTEXITCODE -ne 0) {
  Write-Error "Could not resolve main SHA: $oldMainSha"
  exit 1
}

# A deploy stops the app: never while a post is going out or is due within 60 minutes (6 Dec, Ep.13).
# stdout only: under ErrorActionPreference=Stop, PowerShell 5.1 turns a redirected native stderr line into a stop
$window = & node "$PSScriptRoot\deploy-window.mjs"
$windowExit = $LASTEXITCODE
$window | ForEach-Object { Write-Host $_ }
if ($windowExit -eq 3 -and -not $Force) {
  Write-Error "Deploy refused: a post is going out or is due soon (see above). Deploy after it, or pass -Force."
  exit 1
}
if ($windowExit -ne 0 -and $windowExit -ne 3) {
  if (-not $Force) {
    Write-Error "Could not check the posting schedule (exit $windowExit). Fix that, or pass -Force."
    exit 1
  }
  Write-Warning "Schedule check failed (exit $windowExit); continuing because of -Force."
}

# --- 3. Stop app --------------------------------------------------------------
# From here on the app is off: whatever breaks below, it is started again before this script ends.
trap {
  if ($appStopped) {
    Write-Host "Starting the app again..."
    try { Start-ScheduledTask 'AI Social Manager' } catch { Write-Warning "Start-ScheduledTask failed: $_" }
  }
  break
}

# PowerShell 5.1 takes a redirected stderr line of a program for an error and stops (26 Dec: git's "Updating files: 78%" on a
# slow disk, and the app stayed off). Only the exit code says whether the program failed.
function Invoke-Program([scriptblock]$Command) {
  $ErrorActionPreference = 'Continue'
  & $Command 2>&1 | ForEach-Object { "$_" }
}

Write-Host "Stopping the app..."
$appStopped = $true
& "$PSScriptRoot\stop.ps1"
if ($LASTEXITCODE -ne 0) {
  Write-Warning "stop.ps1 exited $LASTEXITCODE (continuing; the process may already have been stopped)."
}

# --- 4. Pre-deploy DB snapshot ------------------------------------------------

# Default label: branch name with non-alphanumeric runs replaced by '-'.
if (-not $Label) {
  $Label = $Branch -replace '[^A-Za-z0-9]+', '-'
}

$snapshotScript = Join-Path (Split-Path -Parent $Root) 'AI-PopUp-work\rechecks\predeploy-db-snapshot.mjs'

$snapshotPath = $null
if (-not (Test-Path $snapshotScript)) {
  Write-Warning "Snapshot script not found at $snapshotScript -- skipping snapshot."
} else {
  Write-Host "Taking DB snapshot (label: $Label)..."
  $snapshotOut = Invoke-Program { node $snapshotScript $Label }
  if ($LASTEXITCODE -ne 0) {
    Write-Warning "Snapshot failed (exit $LASTEXITCODE): $snapshotOut"
    Write-Error "Deploy aborted: DB snapshot failed. Nothing was merged."
    exit 1
  }
  # The script prints a JSON line; extract the 'out' path from it.
  try {
    $snapshotJson = $snapshotOut | Where-Object { $_ -match '^\{' } | Select-Object -First 1
    if ($snapshotJson) {
      $snapshotPath = ($snapshotJson | ConvertFrom-Json).out
    }
  } catch {
    $snapshotPath = $null
  }
  Write-Host "Snapshot OK: $snapshotPath"
}

# --- 5. Merge -----------------------------------------------------------------
Write-Host "Merging $Branch into main (fast-forward only)..."
Invoke-Program { git merge --ff-only $Branch } | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0) {
  Write-Error "Deploy aborted: git merge --ff-only $Branch failed."
  exit 1
}

$newMainSha = git rev-parse --short main 2>&1
if ($LASTEXITCODE -ne 0) {
  $newMainSha = '(unknown)'
}

# --- 6. Start app, poll health, check the code that runs ----------------------
function Start-AndWait {
  Write-Host "Starting the app..."
  Start-ScheduledTask 'AI Social Manager'
  $script:appStopped = $false
  Write-Host "Waiting for health check ($BaseUrl/api/health) -- up to 90 s..."
  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $deadline) {
    if (Test-AppRunning) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

$healthy = Start-AndWait

# The task that starts the app also runs every 10 minutes: in the middle of a deploy it can start the old code, and the health
# check is fine with that. The app says which commit it was started from ($null: an older release, which does not say it).
$newMain = git rev-parse main
$runs = Get-AppCommit
if ($healthy -and $runs -and $runs -ne $newMain) {
  Write-Host "The app runs old code ($runs): starting it once more..."
  $appStopped = $true
  & "$PSScriptRoot\stop.ps1"
  $healthy = Start-AndWait
  $runs = Get-AppCommit
}
$oldCode = $healthy -and $runs -and $runs -ne $newMain

# --- 7. Summary ---------------------------------------------------------------
Write-Host ""
Write-Host "=== Deploy summary ==="
Write-Host "  Branch merged : $Branch"
Write-Host "  main before   : $oldMainSha"
Write-Host "  main after    : $newMainSha"
if ($snapshotPath) {
  Write-Host "  Snapshot      : $snapshotPath"
} else {
  Write-Host "  Snapshot      : (skipped)"
}
Write-Host "  Code running  : $(if ($runs) { $runs.Substring(0, 8) } else { '(not reported)' })"
if ($oldCode) {
  Write-Host "  Health        : FAIL (the app answers, but it runs old code; run scripts\stop.ps1, then scripts\start.ps1)"
  Write-Host "====================="
  exit 1
} elseif ($healthy) {
  Write-Host "  Health        : OK"
  Write-Host "====================="
} else {
  Write-Host "  Health        : FAIL (app did not respond within 90 s)"
  Write-Host "====================="
  exit 1
}
