// Executes the actual suite against test/env.mjs's disposable databases, never production data.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.join(root, '.unlazy', 'platform-audit');
fs.mkdirSync(out, { recursive: true });
function sourceSnapshot(base = root) {
  const files = [];
  function walk(dir) {
    for (const e of fs.readdirSync(path.join(base, dir), { withFileTypes: true })) {
      const file = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(file);
      else if (e.isFile()) files.push(file);
    }
  }
  for (const dir of ['src', 'public', 'test', 'scripts', 'config']) walk(dir);
  return Object.fromEntries(files.sort().map((file) => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(base, file))).digest('hex')]));
}
const before = sourceSnapshot();
let testRoot = root;
if (process.argv.includes('--snapshot')) {
  testRoot = fs.mkdtempSync(path.join(out, 'verified-tree-'));
  for (const dir of ['src', 'public', 'test', 'scripts', 'config', 'assets']) fs.cpSync(path.join(root, dir), path.join(testRoot, dir), { recursive: true });
  for (const file of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(root, file), path.join(testRoot, file));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(testRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  if (JSON.stringify(sourceSnapshot(testRoot)) !== JSON.stringify(before)) throw new Error('Source changed while creating the verification snapshot. Run again.');
  console.log(`Verification snapshot: ${testRoot}`);
}
const logFile = path.join(out, 'tests.tap');
const fd = fs.openSync(logFile, 'w');
const files = fs.readdirSync(path.join(testRoot, 'test')).filter((f) => f.endsWith('.test.js')).sort().map((f) => `test/${f}`);
const started = new Date();
const run = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', './test/env.mjs', '--test', '--test-reporter=tap', '--test-concurrency=1', ...files], {
  cwd: testRoot, windowsHide: true, stdio: ['ignore', fd, fd], timeout: 15 * 60_000,
});
fs.closeSync(fd);
const output = fs.readFileSync(logFile, 'utf8');
const after = sourceSnapshot(testRoot);
const changedDuringRun = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((file) => before[file] !== after[file]);
const current = sourceSnapshot();
const workingTreeChanged = [...new Set([...Object.keys(before), ...Object.keys(current)])].filter((file) => before[file] !== current[file]);
const count = (name) => Number(output.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? NaN);
const result = { startedAt: started.toISOString(), finishedAt: new Date().toISOString(), node: process.version, exitCode: run.status, signal: run.signal, error: run.error?.message ?? null, tests: count('tests'), pass: count('pass'), fail: count('fail'), skipped: count('skipped'), cancelled: count('cancelled'), todo: count('todo'), logFile, simulatedPlatformAPIs: true, productionDataUsed: false, testedRoot: testRoot, sourceStable: changedDuringRun.length === 0, changedDuringRun, workingTreeChanged };
fs.writeFileSync(path.join(out, 'test-results.json'), JSON.stringify(result, null, 2));
fs.writeFileSync(path.join(out, 'tested-source-sha256.json'), JSON.stringify(before, null, 2));
console.log(JSON.stringify(result));
if (run.status !== 0 || !result.tests || result.pass !== result.tests || result.fail || result.skipped || result.cancelled || result.todo || !result.sourceStable) {
  if (!result.sourceStable) console.error('Source changed during verification; this run cannot certify a stable version.');
  console.error(output.slice(-14000));
  process.exitCode = 1;
} else console.log('PLATFORM_AUDIT_TESTS_PASSED');
