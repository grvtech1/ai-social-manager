// The W3.2 tests use test/env.mjs. The screenshot override is an existing
// disposable data directory, owned and removed by the caller just like the seed.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { ROOT } from '../src/config.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { MAIN_DATA } from '../scripts/acceptance/safe-scratch.mjs';

// src/config.js with ASM_DATA_DIR absent. Also protect the checkout sharing this worktree's git directory.
const fallback = path.join(ROOT, 'data');
const real = p => fs.realpathSync.native(p);
const key = p => path.resolve(p).toLowerCase();
const inside = (p, root) => key(p).startsWith(key(root) + path.sep);

function protectedPath(p) {
  // A checkout need not have a data directory. Still resolve any aliases of its parent.
  try { return real(p); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return path.join(real(path.dirname(p)), path.basename(p));
  }
}

export function checkedDirectory(dir, roots, protectedDirs, resolve = real) {
  if (!dir || !path.isAbsolute(dir)) throw Error('Set ASM_DATA_DIR to an absolute scratch directory.');
  const forbidden = p => protectedDirs.some(root => key(root) === key(p) || inside(p, root) || inside(root, p));
  if (forbidden(dir)) throw Error('Refusing a protected data directory.');
  if (roots.some(root => key(root) === key(dir)) || !roots.some(root => inside(dir, root))) throw Error('Use a directory below the scratch root.');
  const actual = resolve(dir);
  if (forbidden(actual)) throw Error('Refusing a protected data directory.');
  if (roots.some(root => key(resolve(root)) === key(actual)) || !roots.some(root => inside(actual, resolve(root)))) throw Error('Path leaves the scratch root.');
  return actual;
}

export function serverDirectory(env = process.env) {
  if (!env.ASM_DATA_DIR) throw Error('Set ASM_DATA_DIR before starting a test server.');
  if (!MAIN_DATA) throw Error('Cannot identify the main checkout.');
  // The configured test temp folder and this checkout are siblings under scratch/wt. Only wt itself is a
  // root: its parent also holds old copies of live data.
  const wt = path.dirname(ROOT);
  const roots = [os.tmpdir()];
  if (path.basename(wt) === 'wt' && key(path.dirname(os.tmpdir())) === key(wt)) roots.push(wt);
  const blocked = [fallback, MAIN_DATA].flatMap(p => [p, protectedPath(p)]);
  const validate = dir => {
    const actual = checkedDirectory(dir, roots, blocked);
    if (!fs.statSync(actual).isDirectory() || inside(actual, ROOT) || key(actual) === key(ROOT)) {
      throw Error('Use a scratch data directory outside the checkout.');
    }
    return actual;
  };
  const data = validate(env.ASM_DATA_DIR);
  return env.V5_SHOTS_DATA ? validate(env.V5_SHOTS_DATA) : data;
}

export function assertNoAttempts(dir) {
  const db = new DatabaseSync(path.join(dir, 'app.db'), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM publish_attempts').get().n, 0, 'Unexpected publish attempt');
  } finally { db.close(); }
}

async function freePort(exclude) {
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port === 8787 || port === exclude ? freePort(exclude) : port;
}

async function waitForServer(child, base, dir) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null || child.signalCode) throw Error('Scratch server exited before startup.');
    try {
      const pid = fs.readFileSync(path.join(dir, 'app.pid'), 'utf8').trim();
      if (pid === String(child.pid) && (await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch { /* The PID file and the listener may still be starting. */ }
    await sleep(200);
  }
  throw Error('Scratch server did not become ready.');
}

/** Read-only by default: a write needs `allowWrite: true`, so a real-data copy is never changed by accident. */
export function scratchClient(base, dir) {
  const key = fs.readFileSync(path.join(dir, 'session.key'), 'utf8').trim();
  const cookie = SESSION_COOKIE + '=' + key;
  const request = (route, { allowWrite = false, ...options } = {}) => {
    const url = new URL(route, base);
    if (url.origin !== base) throw Error('Only the scratch server can be called.');
    const method = String(options.method ?? 'GET').toUpperCase();
    if (!allowWrite && method !== 'GET' && method !== 'HEAD') {
      throw Error('Pass allowWrite: true to send ' + method + ' to the scratch server.');
    }
    const headers = new Headers(options.headers);
    headers.set('Cookie', cookie);
    return fetch(url, { ...options, headers, redirect: 'error' });
  };
  const get = async route => {
    const response = await request(route);
    assert.equal(response.status, 200, 'GET failed for ' + route);
    const body = await response.json();
    assert.equal(body.ok, true);
    return body.data;
  };
  return { base, dir, key, request, get };
}

/** Refuses a symlink, a junction or a hard-linked file at any depth, so a scratch copy cannot reach other data. */
export function assertUnlinked(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink() || (entry.isFile() && fs.statSync(full).nlink !== 1)) {
      throw Error('Use an independent scratch folder without linked files.');
    }
    if (entry.isDirectory()) assertUnlinked(full);
  }
}

// Windows does not end grandchildren with their parent. A process that is already gone is not an error.
function killTree(pid) {
  if (process.platform !== 'win32') return Promise.resolve();
  return new Promise(resolve => {
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve());
  });
}

/** `publicDir`: a test's own copy of public/, when it changes files while the server runs. */
export async function startW32Server(t, { publicDir = path.join(ROOT, 'public') } = {}) {
  const dir = serverDirectory();
  if (typeof t?.after !== 'function') throw Error('A test teardown hook is required.');
  assertUnlinked(dir);
  assertNoAttempts(dir);
  const port = await freePort();
  const share = await freePort(port);
  const base = 'http://127.0.0.1:' + port;
  const env = { ...process.env, ASM_HOST: '127.0.0.1', ASM_PORT: String(port), ASM_SHARE_PORT: String(share),
    REEL_SCRATCH: path.join(dir, 'tmp'), ASM_PUBLIC_DIR: publicDir,
    ASM_DATA_DIR: dir, ASM_MODELS_DIR: path.join(dir, 'models'), ASM_NO_WORKER: '1', ASM_OFFLINE: '1',
    ASM_DISABLE_WHISPER: '1', ASM_NO_MODEL_DOWNLOADS: '1' };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'],
    { cwd: ROOT, env, windowsHide: true, stdio: 'ignore' });
  await trackServer(t, child, dir);
  await waitForServer(child, base, dir);
  return scratchClient(base, dir);
}

export async function trackServer(t, child, dir) {
  const closed = new Promise(resolve => child.once('close', resolve).once('error', resolve));
  t.after(async () => {
    if (child.pid && child.exitCode === null && !child.signalCode) {
      await killTree(child.pid); // first: once the parent is gone its tree cannot be found
      child.kill();
    }
    await closed;
    assertNoAttempts(dir);
  });
  await new Promise((resolve, reject) => child.once('error', reject).once('spawn', resolve));
}
