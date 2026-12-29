#!/usr/bin/env node
// CI key scan (W7.1): fails when a tracked file holds something shaped like a real API key or private key, or when a
// database, env, key or secret file is tracked at all, or a line holds the user folder of a real person. It prints the
// file, line and kind, never the value.
// Rules live in scripts/ci-key-scan-lib.mjs. Limits: it checks the files as they are now, not every commit in a push,
// so GitHub push protection is the guard that stops a key before it is public. Names and emails on their own are a
// separate matter and are not looked for.
//
// Run:  node scripts/ci-key-scan.mjs     Exit: 0 = clean, 1 = something found, 2 = the scan could not run.

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findKeys, isForbiddenPath, decodeForScan, findUserFolders, USER_FOLDER_PENDING } from './ci-key-scan-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_FILE_BYTES = 50 * 1024 * 1024; // memory guard only; anything bigger is reported as not scanned

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
}

function scanFile(rel, skipped) {
  const abs = resolve(ROOT, rel);
  let size;
  try {
    size = statSync(abs).size;
  } catch {
    return []; // deleted in the working tree but still in the index
  }
  if (size > MAX_FILE_BYTES) {
    skipped.big.push(rel);
    return [];
  }
  const text = decodeForScan(readFileSync(abs));
  if (text === null) {
    skipped.binary += 1;
    return [];
  }
  const folders = USER_FOLDER_PENDING.has(rel) ? [] : findUserFolders(text);
  return [...findKeys(text), ...folders].map((h) => `${rel}:${h.line} ${h.name}`);
}

function main() {
  let files;
  try {
    files = trackedFiles();
  } catch (err) {
    console.error(`ci-key-scan: git ls-files failed: ${err.message}`);
    return 2;
  }
  if (files.length === 0) {
    console.error('ci-key-scan: no tracked files found, nothing was scanned');
    return 2;
  }
  const skipped = { binary: 0, big: [] };
  const problems = [
    ...files.filter(isForbiddenPath).map((f) => `${f} is a database, env, key or secret file and must not be tracked`),
    ...files.flatMap((f) => scanFile(f, skipped)),
    ...skipped.big.map((f) => `${f} is over ${MAX_FILE_BYTES / 1024 / 1024} MB and was not scanned`),
  ];
  if (problems.length) {
    console.error(`ci-key-scan: ${problems.length} problem(s)\n${problems.join('\n')}`);
    return 1;
  }
  console.log(`ci-key-scan: ${files.length} tracked files (${skipped.binary} binary, not read), no keys, secret files or user folders`);
  return 0;
}

process.exitCode = main();
