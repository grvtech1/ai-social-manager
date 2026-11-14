#!/usr/bin/env node
// Weekly OSV-Scanner check of package-lock.json against the OSV.dev advisory database (Pick 8 of the 11 Nov R&D report).
// There is no root Python requirements file in this repo: the Python tools run in per-tool venvs and on Kaggle, which pin
// their own packages.
//
// Run:  npm run security:osv      (or: node scripts/osv-scan.mjs)
// Exit: 0 = no known vulnerabilities, 1 = vulnerabilities found (osv-scanner's own code), 2 = osv-scanner is not
//       installed, 3 = it could not run (spawn error or timeout), any other code = osv-scanner's own (127 error,
//       128 no packages found: https://google.github.io/osv-scanner/output/#return-codes).
//
// Needs the free, open-source osv-scanner (Google) on PATH, once:  winget install Google.OSVScanner
// (or the binary from https://github.com/google/osv-scanner/releases, or: go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest)
// The scan flag form `osv-scanner scan -L <lockfile>` is the one in https://google.github.io/osv-scanner/usage/ (V2).

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BYTES = 512 * 1024; // output cap: a runaway scan cannot flood the console
const TIMEOUT_MS = 180_000; // osv.dev unreachable must not hang the weekly check

const INSTALL_HELP = `osv-scanner is not installed (or not on PATH).

Install it once, free and open-source (Google):
  winget install Google.OSVScanner
  or download from https://github.com/google/osv-scanner/releases (rename the file to osv-scanner.exe, add its folder to PATH)
  or: go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest

Then run this again: npm run security:osv
`;

function installed() {
  try {
    execFileSync('osv-scanner', ['--version'], { stdio: 'ignore', timeout: 15_000 });
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    return true; // it ran but returned an error for --version: it is there
  }
}

if (!installed()) {
  process.stderr.write(INSTALL_HELP);
  process.exit(2);
}

const lockfile = resolve(ROOT, 'package-lock.json');
if (!existsSync(lockfile)) {
  process.stderr.write('package-lock.json not found: nothing to scan.\n');
  process.exit(1);
}

process.stdout.write(`osv-scanner: scanning ${lockfile}\n`);
try {
  const out = execFileSync('osv-scanner', ['scan', '-L', lockfile], { encoding: 'utf8', maxBuffer: MAX_BYTES, timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  process.stdout.write(out);
  process.stdout.write('\nosv-scanner: no known vulnerabilities found.\n');
} catch (err) {
  const stdout = String(err.stdout ?? '').slice(0, MAX_BYTES);
  const stderr = String(err.stderr ?? '').slice(0, MAX_BYTES);
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  if (typeof err.status === 'number') process.exit(err.status); // osv-scanner's own code (1 = vulnerabilities found)
  process.stderr.write(`osv-scanner could not run (${err.code ?? 'error'}): ${String(err.message ?? err).slice(0, 200)}\n`);
  process.exit(3);
}
