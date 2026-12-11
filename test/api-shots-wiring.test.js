// P1D D3: the real server (src/server.js) has the shot routes, behind the same guard as every other write. It runs on free ports with
// its own throw-away data folder (never port 8787, never the live data folder). Nothing is made: the video does not exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 19000 + Math.floor(Math.random() * 1000) * 2;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-shots-wire-'));
let child;
let token;
let cookie;

async function waitFor(fn, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const r = await fn();
      if (r) return r;
    } catch {
      // not ready
    }
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

const get = (p) => fetch(`${base}${p}`, { headers: { Cookie: cookie } });
const post = (p, body, headers = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: JSON.stringify(body) });

test.before(async () => {
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_OFFLINE: '1' }, stdio: 'ignore' });
  await waitFor(async () => (await fetch(`${base}/api/health`)).ok);
  cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  token = (await (await get('/')).text()).match(/name="csrf-token" content="([^"]+)"/)[1];
});

test.after(async () => {
  try {
    await post('/api/ops/shutdown', {}, { 'X-CSRF-Token': token });
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('remake is a guarded write: no token is refused; with the token an unknown video is a plain 404 envelope', async () => {
  const refused = await post('/api/content/cnt_nope/shots/s1/remake', {});
  assert.equal(refused.status, 403);
  const reply = await post('/api/content/cnt_nope/shots/s1/remake', {}, { 'X-CSRF-Token': token });
  assert.equal(reply.status, 404);
  const body = await reply.json();
  assert.deepEqual([body.ok, body.data, body.error.code, body.error.message], [false, null, 'not_found', 'Content item not found']);
});

test('the preview of a shot that was never made is a plain 404, and a bad look is a 422', async () => {
  const none = await get('/api/content/cnt_nope/shots/s1/preview?look=screen');
  assert.equal(none.status, 404);
  assert.equal((await get('/api/content/cnt_nope/shots/s1/preview?look=banana')).status, 422);
});
