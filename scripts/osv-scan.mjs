#!/usr/bin/env node
// Pick 8 (14 Nov 2026): weekly OSV-Scanner vulnerability check.
// Scans package-lock.json (npm) and requirements.txt (Python creator tools)
// against the OSV.dev advisory database.
//
// Run:  node scripts/osv-scan.mjs
//       npm run security:osv
//
// REQUIRES: osv-scanner binary on PATH.
// Install (one-time, Windows — Rs 0, open-source):
//   winget install Google.OSVScanner
//   -- or download the binary from https://github.com/google/osv-scanner/releases
//      (pick osv-scanner_windows_amd64.exe, rename to osv-scanner.exe, put on PATH)
//   -- or via Go: go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest
//
// Offline mode: osv-scanner can work without network if the database is downloaded.
// See: https://google.github.io/osv-scanner/

import { execFileSync, execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BYTES = 512 * 1024; // cap output to 512 KB to avoid runaway scan output

/** Returns true if the named executable is on PATH. */
function onPath(cmd) {
  try {
    execSync(`where "${cmd}" 2>nul`, { stdio: 'pipe', encoding: 'utf8' });
    return true;
  } catch {
    return false;
  }
}

if (!onPath('osv-scanner')) {
  process.stderr.write(`
osv-scanner is not installed (or not on PATH).

Install it once — it is free and open-source (Google):
  winget install Google.OSVScanner
  -- or download from https://github.com/google/osv-scanner/releases
     (osv-scanner_windows_amd64.exe → rename to osv-scanner.exe → add folder to PATH)
  -- or via Go: go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest

Then run this script again: node scripts/osv-scan.mjs
`.trimStart());
  process.exit(1);
}

// Build the list of targets to scan.
const targets = [];

const lockfile = resolve(ROOT, 'package-lock.json');
if (existsSync(lockfile)) {
  targets.push('--lockfile', lockfile);
} else {
  process.stderr.write('Warning: package-lock.json not found — npm scan skipped.\n');
}

const reqsTxt = resolve(ROOT, 'requirements.txt');
if (existsSync(reqsTxt)) {
  targets.push('--lockfile', reqsTxt);
} else {
  process.stderr.write('Warning: requirements.txt not found — Python scan skipped.\n');
}

if (targets.length === 0) {
  process.stderr.write('No lock files found to scan.\n');
  process.exit(1);
}

process.stdout.write('osv-scanner: scanning\n');
for (let i = 0; i < targets.length; i += 2) {
  process.stdout.write(`  ${targets[i + 1]}\n`);
}

try {
  const out = execFileSync('osv-scanner', ['scan', '--format=table', ...targets], {
    encoding: 'utf8',
    maxBuffer: MAX_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  process.stdout.write(out);
  process.stdout.write('\nosv-scanner: no known vulnerabilities found.\n');
} catch (err) {
  // osv-scanner exits non-zero when vulnerabilities are found (exit 1) or on
  // internal error (exit 127+). Both cases print their own output.
  const stdout = (err.stdout ?? '').slice(0, MAX_BYTES);
  const stderr = (err.stderr ?? '').slice(0, MAX_BYTES);
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exit(typeof err.status === 'number' ? err.status : 1);
}
