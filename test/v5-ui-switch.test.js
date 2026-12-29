// App v5 P1A (first PR): the third interface (ui = 3, public/v5/index.html). The pure helpers accept 3; the real server serves the v5
// shell only through "/" (never as a plain static file), /?ui=2 still opens v2, and the ui.version default stays 1.
// Servers run in child processes, each with its own data folder (same pattern as test/ui-switch.test.js).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { SHELLS, parseUi, pickShell, uiCookie } from '../src/web/ui-switch.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let nextPort = 20400 + Math.floor(Math.random() * 400) * 2;
const FLAGS = 'Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict';

const isV5 = (html) => html.includes('/v5/app.js');
const isV2 = (html) => html.includes('/v2/app.js') && !isV5(html);
const isV1 = (html) => html.includes('/css/app.css') && !html.includes('/v2/app.js') && !isV5(html);
const tokenOf = (html) => html.match(/name="csrf-token" content="([^"]+)"/)?.[1];

describe('ui-switch helpers: 3 is the v5 shell', () => {
  it('parseUi accepts exactly 1, 2 and 3', () => {
    assert.equal(parseUi(3), 3);
    assert.equal(parseUi('3'), 3);
    for (const bad of ['4', 4, '03', '3 ', '3x', '3.0', 0, '0']) assert.equal(parseUi(bad), null, JSON.stringify(bad));
  });

  it('SHELLS maps each interface to its file under public/', () => {
    assert.deepEqual({ ...SHELLS }, { 1: 'index.html', 2: 'v2/index.html', 3: 'v5/index.html' });
    assert.ok(Object.isFrozen(SHELLS));
  });

  it('uiCookie and pickShell take 3', () => {
    assert.equal(uiCookie(3), `ui=3; ${FLAGS}`);
    assert.equal(pickShell({ cookie: '3', setting: 1 }), 3);
    assert.equal(pickShell({ cookie: null, setting: 3 }), 3);
    assert.equal(pickShell({ cookie: '2', setting: 3 }), 2, 'the cookie still wins');
    assert.throws(() => uiCookie(4), TypeError);
  });
});

async function bootServer({ publicDir } = {}) {
  const port = nextPort;
  nextPort += 2;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-v5-switch-'));
  const call = ({ method = 'GET', path: p, headers = {}, body }) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, raw, text: res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8') });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
  const s = { port, dataDir, call, cookie: null, csrf: null, child: null };
  s.laptop = (p, extra = {}) => call({ path: p, ...extra, headers: { Cookie: s.cookie, ...(extra.headers ?? {}) } });
  s.withUi = (value) => ({ headers: { Cookie: `${s.cookie}; ui=${value}` } });
  s.putSettings = (patch) => call({ method: 'PUT', path: '/api/settings', headers: { Cookie: s.cookie, 'X-CSRF-Token': s.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  s.child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, ...(publicDir ? { ASM_PUBLIC_DIR: publicDir } : {}), ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_NO_WORKER: '1', ASM_TAILSCALE_EXE: path.join(dataDir, 'no-tailscale.exe') },
    stdio: 'ignore',
  });
  try {
    const end = Date.now() + 25000;
    for (;;) {
      try {
        if ((await call({ path: '/api/health' })).status === 200) break;
      } catch {
        // not up yet
      }
      if (Date.now() > end) throw new Error('server did not start');
      await new Promise((r) => setTimeout(r, 300));
    }
    s.cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
    s.csrf = tokenOf((await s.laptop('/')).text);
  } catch (err) {
    await stopServer(s);
    throw err;
  }
  return s;
}

async function stopServer(s) {
  try {
    if (s.csrf) {
      await s.call({ method: 'POST', path: '/api/ops/shutdown', headers: { Cookie: s.cookie, 'X-CSRF-Token': s.csrf, 'Content-Type': 'application/json' }, body: '{}' });
      await new Promise((r) => setTimeout(r, 1500));
    }
  } finally {
    if (s.child?.exitCode === null) {
      s.child.kill();
      await new Promise((r) => s.child.once('exit', r));
    }
    try {
      fs.rmSync(s.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows may hold the database briefly
    }
  }
}

describe('server: the v5 shell (real public/)', () => {
  let s;
  before(async () => { s = await bootServer(); });
  after(async () => { if (s) await stopServer(s); });

  it('the default is the new screens; with ui.version 1 and no cookie the first interface is served', async () => {
    const settings = JSON.parse((await s.laptop('/api/settings')).text).data;
    assert.equal(settings.defaults.ui.version, 3);
    assert.equal(settings.settings.ui.version, 3);
    assert.ok(isV5((await s.laptop('/')).text));
    assert.equal((await s.putSettings({ ui: { version: 1 } })).status, 200); // the cases below start from the classic pages
    assert.ok(isV1((await s.laptop('/')).text));
  });

  it('GET /?ui=3 -> 303 to "/" with the ui=3 cookie; then / is the v5 shell with the same CSRF token', async () => {
    const v1 = await s.laptop('/');
    const res = await s.laptop('/?ui=3');
    assert.equal(res.status, 303);
    assert.equal(res.headers.location, '/');
    assert.deepEqual(res.headers['set-cookie'], [`ui=3; ${FLAGS}`]);
    const v5 = await s.laptop('/', s.withUi(3));
    assert.equal(v5.status, 200);
    assert.ok(isV5(v5.text), 'v5 shell');
    assert.equal(v5.headers['cache-control'], 'no-store');
    assert.equal(tokenOf(v5.text), tokenOf(v1.text), 'one CSRF token for every shell');
    assert.ok(!v5.text.includes('__CSRF_TOKEN__'));
    assert.equal((await s.laptop('/index.html', s.withUi(3))).text, v5.text);
  });

  it('/?ui=2&to=video&id=... -> 303 to that video in look 2; an odd id or name, or another look, goes to plain "/"', async () => {
    const ok = await s.laptop('/?ui=2&to=video&id=cnt_1');
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.location, '/#/videos/cnt_1');
    assert.deepEqual(ok.headers['set-cookie'], [`ui=2; ${FLAGS}`]);
    for (const q of ['to=video&id=a%2Fb', 'to=video&id=a%0D%0ASet-Cookie:x', 'to=elsewhere', 'to=video']) {
      assert.equal((await s.laptop(`/?ui=2&${q}`)).headers.location, '/', q);
    }
    assert.equal((await s.laptop('/?ui=1&to=video&id=cnt_1')).headers.location, '/');
    const far = await s.laptop('/?ui=2&to=video&id=cnt_1', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(far.status, 200, 'a link from another site still switches nothing');
    assert.equal(far.headers['set-cookie'], undefined);
  });

  it('/?ui=2 still opens v2 (and /?ui=1 the first)', async () => {
    const two = await s.laptop('/?ui=2');
    assert.equal(two.status, 303);
    assert.deepEqual(two.headers['set-cookie'], [`ui=2; ${FLAGS}`]);
    assert.ok(isV2((await s.laptop('/', s.withUi(2))).text));
    assert.ok(isV1((await s.laptop('/', s.withUi(1))).text));
  });

  it('/launch?k=KEY&ui=3 signs in and sets ui=3', async () => {
    const key = s.cookie.slice('asm_session='.length);
    const res = await s.call({ path: `/launch?k=${encodeURIComponent(key)}&ui=3` });
    assert.equal(res.status, 302);
    assert.ok(res.headers['set-cookie'].some((c) => c.startsWith('ui=3;')));
  });

  it('settings accept ui.version 3 (then / with no cookie is v5) and still refuse 4', async () => {
    assert.equal((await s.putSettings({ ui: { version: 4 } })).status, 422);
    try {
      assert.equal((await s.putSettings({ ui: { version: 3 } })).status, 200);
      assert.ok(isV5((await s.laptop('/')).text));
      assert.ok(isV2((await s.laptop('/', s.withUi(2))).text), 'the cookie still wins');
    } finally {
      assert.equal((await s.putSettings({ ui: { version: 1 } })).status, 200);
    }
  });

  it('GET /v5/index.html is 404 in every spelling (never served as a plain static file)', async () => {
    const spellings = ['/v5/index.html', '/V5/Index.HTML', '/v5//index.html', '/v5/index.html/', '/v5/index.html.', '/v5/index.html::$DATA', '/v5/', '/js/../v5/index.html', '/v5/INDEX~1.HTM'];
    for (const p of spellings) {
      for (const extra of [s.withUi(3), {}]) {
        const res = await s.laptop(p, extra);
        assert.equal(res.status, 404, p);
        assert.ok(!res.text.includes('<html'), p);
      }
    }
  });

  it('the v5 code and styles are plain static files', async () => {
    const js = await s.laptop('/v5/app.js');
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /javascript/);
  });
});

describe('server: no v5 shell file', () => {
  let s;
  let publicDir;
  before(async () => {
    publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-v5-public-'));
    fs.copyFileSync(path.join(root, 'public', 'index.html'), path.join(publicDir, 'index.html'));
    s = await bootServer({ publicDir });
  });
  after(async () => {
    try {
      if (s) await stopServer(s);
    } finally {
      fs.rmSync(publicDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('/?ui=3 is ignored and a ui=3 cookie serves the first interface', async () => {
    const res = await s.laptop('/?ui=3');
    assert.equal(res.status, 200);
    assert.equal(res.headers['set-cookie'], undefined);
    assert.ok(isV1((await s.laptop('/', s.withUi(3))).text));
  });
});
