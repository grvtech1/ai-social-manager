// scripts/deploy.ps1 in a made-up repo: never the live app. common.ps1, stop.ps1 and the schedule check are stand-ins, and
// "start the app" only writes a line into a file. What is tested: the app is on again whatever happens after it was stopped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const skip = process.platform !== 'win32' && 'deploy.ps1 runs in Windows PowerShell only';
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'deploy.ps1');
const COMMON = `$ErrorActionPreference = 'Stop'
$BaseUrl = 'http://127.0.0.1:1'
$Starts = Join-Path $env:DEPLOY_TEST_DIR 'starts.txt'
function Test-AppRunning { return (Test-Path $Starts) }
function Start-ScheduledTask([string]$Name) { Add-Content -Path $Starts -Value $Name }
function Get-AppCommit {
  $says = @(Get-Content (Join-Path $env:DEPLOY_TEST_DIR 'says.txt'))
  $says[[Math]::Min(@(Get-Content $Starts).Count, $says.Count) - 1] -replace 'main', (git rev-parse main)
}
`;
const OLD = '0'.repeat(40);

/**
 * A repo on main with one commit waiting on feat/x, and a git of its own that talks like git on a slow disk.
 * says: the commit the app names after its first start, its second start ('main' = the new one, '' = it does not say).
 */
function world(t, { stop = 'exit 0', copy = null, says = ['main'] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-script-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const repo = path.join(dir, 'app');
  const bin = path.join(dir, 'bin');
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const realGit = execFileSync('where', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
  put(path.join(bin, 'git.cmd'), `@echo off\r\nif "%1"=="merge" echo Updating files:  78%% (405/514) 1>&2\r\n"${realGit}" %*\r\n`);
  put(path.join(repo, 'scripts', 'deploy.ps1'), fs.readFileSync(SCRIPT, 'utf8'));
  put(path.join(repo, 'scripts', 'common.ps1'), COMMON);
  put(path.join(repo, 'scripts', 'stop.ps1'), `${stop}\n`);
  put(path.join(dir, 'says.txt'), `${says.join('\n')}\n`);
  put(path.join(repo, 'scripts', 'deploy-window.mjs'), "console.log('No post is due.');\n");
  if (copy) put(path.join(dir, 'AI-PopUp-work', 'rechecks', 'predeploy-db-snapshot.mjs'), copy);
  const git = (...args) => execFileSync(realGit, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'first');
  git('switch', '-qc', 'feat/x');
  put(path.join(repo, 'new.txt'), 'new\n');
  git('add', '-A');
  git('commit', '-qm', 'second');
  git('switch', '-q', 'main');
  const deploy = () => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'scripts', 'deploy.ps1'), '-Branch', 'feat/x'], {
    cwd: repo, encoding: 'utf8', timeout: 90_000, env: { ...process.env, PATH: `${bin};${process.env.PATH}`, DEPLOY_TEST_DIR: dir },
  });
  const starts = () => { try { return fs.readFileSync(path.join(dir, 'starts.txt'), 'utf8').trim().split(/\r?\n/).length; } catch { return 0; } };
  return { deploy, starts, atNewest: () => git('rev-parse', 'main') === git('rev-parse', 'feat/x') };
}

test('git writes its progress to stderr on a slow disk: the deploy goes on and the app is started', { skip, timeout: 120_000 }, (t) => {
  const w = world(t);
  const r = w.deploy();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(w.atNewest(), 'main has the new commit');
  assert.equal(w.starts(), 1, 'the app is started once');
  assert.match(r.stdout, /Health\s+: OK/);
});

test('a warning of the database copy does not stop the deploy, and the copy is named in the summary', { skip, timeout: 120_000 }, (t) => {
  const w = world(t, { copy: "console.error('(node:1) ExperimentalWarning: SQLite is new');\nconsole.log(JSON.stringify({ out: 'copy.db' }));\n" });
  const r = w.deploy();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Snapshot\s+: copy\.db/);
  assert.equal(w.starts(), 1);
});

test('a database copy that fails: nothing is merged, the app is started again, the deploy says so', { skip, timeout: 120_000 }, (t) => {
  const w = world(t, { copy: "console.error('disk full');\nprocess.exit(2);\n" });
  const r = w.deploy();
  assert.notEqual(r.status, 0);
  assert.equal(w.atNewest(), false, 'main stays where it was');
  assert.equal(w.starts(), 1, 'started once, not twice');
  assert.match(r.stdout + r.stderr, /disk full/);
});

test('a step that breaks after the app was stopped: the app is started again all the same', { skip, timeout: 120_000 }, (t) => {
  const w = world(t, { stop: "throw 'something new went wrong'" });
  const r = w.deploy();
  assert.notEqual(r.status, 0);
  assert.equal(w.starts(), 1);
  assert.match(r.stdout + r.stderr, /something new went wrong/);
});

test('the ten-minute task started the old code in the middle of the deploy: the app is started once more, then the new code runs', { skip, timeout: 120_000 }, (t) => {
  const w = world(t, { says: [OLD, 'main'] });
  const r = w.deploy();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.starts(), 2);
  assert.match(r.stdout, /Health\s+: OK/);
});

test('the old code still runs after the second start: the deploy says so and does not call it OK', { skip, timeout: 120_000 }, (t) => {
  const w = world(t, { says: [OLD] });
  const r = w.deploy();
  assert.notEqual(r.status, 0);
  assert.equal(w.starts(), 2, 'started once more, not for ever');
  assert.match(r.stdout, /runs old code/);
  assert.doesNotMatch(r.stdout, /Health\s+: OK/);
});

test('an older release does not name its commit (a step back): that is no failure', { skip, timeout: 120_000 }, (t) => {
  const w = world(t, { says: [''] });
  const r = w.deploy();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(w.starts(), 1);
  assert.match(r.stdout, /Code running\s+: \(not reported\)/);
});
