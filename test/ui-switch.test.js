// R4-V2 F1 (P1 server half): the ui.version switch on the real server (child processes, each with its own data folder).
// Needs the packages (zod) -> runs in the integration worktree. Also checks the shell and static wiring of src/server.js.
// Three servers are started one after the other: (1) and (2) on a TEMP copy of public/ (env ASM_PUBLIC_DIR, read in
// src/config.js) with no second shell file / one that cannot be read; (3) the real public/ (a stub shell is laid only if
// the shell package's real file is not there).
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PHONE_COOKIE } from '../src/web/phone.js';
import { SECURITY_HEADERS } from '../src/web/http.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let nextPort = 19500 + Math.floor(Math.random() * 400) * 2;
const PHONE_HOST = 'laptop.tail0uiswitch.ts.net';
const FLAGS = 'Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict';

const isV3 = (html) => html.includes('/v5/');
const isV2 = (html) => html.includes('/v2/') && !isV3(html); // the new screens borrow fonts from /v2/
const isV1 = (html) => html.includes('/css/app.css') && !html.includes('/v2/');
const tokenOf = (html) => html.match(/name="csrf-token" content="([^"]+)"/)?.[1];
const noSetCookie = (res, why) => assert.equal(res.headers['set-cookie'], undefined, why);

// ---- the second shell file (public/v2/index.html) is the shell package's. This test lays a stub only when there is none. ----
const v2Dir = path.join(root, 'public', 'v2');
const v2File = path.join(v2Dir, 'index.html');
const STUB_MARK = '<!-- asm-test-stub: test/ui-switch.test.js, safe to delete -->';
const stub = `<!doctype html>${STUB_MARK}<html lang="en"><head><meta charset="utf-8"><meta name="csrf-token" content="__CSRF_TOKEN__"><title>Second interface</title><link rel="stylesheet" href="/v2/css/v2.css"></head><body></body></html>`;
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const isLeftoverStub = (file) => readText(file)?.includes(STUB_MARK) === true;
let laidDir = false;
let laidFile = false;

// The cleanup is synchronous, deletes only what this test laid and only while it still has the stub's exact content
// (so a real file the shell package writes meanwhile is never removed), and also runs when the process exits.
function removeStub() {
  if (laidFile && readText(v2File) === stub) fs.rmSync(v2File, { force: true });
  laidFile = false;
  if (laidDir) {
    try { fs.rmdirSync(v2Dir); } catch { /* the shell package put files there: leave them */ }
    laidDir = false;
  }
}
process.on('exit', removeStub);

function layStub() {
  if (isLeftoverStub(v2File)) {
    fs.writeFileSync(v2File, stub); // replace the leftover of a killed run with this run's own, and own it
    laidFile = true;
    return;
  }
  if (fs.existsSync(v2File)) return; // the real file
  if (!fs.existsSync(v2Dir)) {
    fs.mkdirSync(v2Dir);
    laidDir = true;
  }
  fs.writeFileSync(v2File, stub, { flag: 'wx' });
  laidFile = true;
}

// ---- a server in a child process ----
async function bootServer({ publicDir } = {}) {
  const port = nextPort;
  nextPort += 2;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-ui-switch-'));
  const call = ({ method = 'GET', path: p, host = `127.0.0.1:${port}`, headers = {}, body }) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: host, ...headers } }, (res) => {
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
  s.putSettings = (patch, token = s.csrf) => call({ method: 'PUT', path: '/api/settings', headers: { Cookie: s.cookie, 'X-CSRF-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  s.child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, ...(publicDir ? { ASM_PUBLIC_DIR: publicDir } : {}), ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_NO_WORKER: '1', ASM_PHONE_HOST: PHONE_HOST, ASM_TAILSCALE_EXE: path.join(dataDir, 'no-tailscale.exe') },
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

// ---- 1 and 2: no usable second shell. The server runs on a small TEMP copy of public/ (ASM_PUBLIC_DIR, read in src/config.js), so
// these suites run whatever is in the real public/v2/ - also now that the shell package's real file exists. ----
function noSecondShell(title, { makeV2 }) {
  describe(title, () => {
    let s;
    let publicDir;
    before(async () => {
      publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-public-copy-'));
      fs.copyFileSync(path.join(root, 'public', 'index.html'), path.join(publicDir, 'index.html')); // the first shell, the only file the app reads at start
      makeV2(publicDir);
      s = await bootServer({ publicDir });
    });
    after(async () => {
      try {
        if (s) await stopServer(s);
      } finally {
        fs.rmSync(publicDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    });

    it('the app starts and serves the first interface', async () => {
      const res = await s.laptop('/');
      assert.equal(res.status, 200);
      assert.ok(isV1(res.text));
      assert.ok(tokenOf(res.text), 'with its CSRF token');
      assert.equal((await s.laptop('/api/health')).status, 200);
    });

    it('GET /?ui=2 is ignored: the first interface, no Set-Cookie', async () => {
      const res = await s.laptop('/?ui=2');
      assert.equal(res.status, 200);
      assert.ok(isV1(res.text));
      noSetCookie(res, '/?ui=2');
    });

    it('GET /?ui=1 still switches to the first interface (it is always offered)', async () => {
      const res = await s.laptop('/?ui=1');
      assert.equal(res.status, 303);
      assert.equal(res.headers.location, '/');
      assert.equal(res.headers['set-cookie'][0], `ui=1; ${FLAGS}`);
    });

    it('a ui=2 cookie or the setting at 2 still serves the first interface', async () => {
      assert.ok(isV1((await s.laptop('/', s.withUi(2))).text), 'cookie 2');
      try {
        assert.equal((await s.putSettings({ ui: { version: 2 } })).status, 200);
        assert.ok(isV1((await s.laptop('/')).text), 'setting 2, no cookie');
        assert.ok(isV1((await s.laptop('/', s.withUi(2))).text), 'setting 2 and cookie 2');
        assert.ok(isV1((await s.laptop('/index.html')).text));
      } finally {
        assert.equal((await s.putSettings({ ui: { version: 1 } })).status, 200);
      }
    });

    it('/v2/index.html is 404', async () => {
      for (const p of ['/v2/index.html', '/v2/']) assert.equal((await s.laptop(p)).status, 404, p);
    });
  });
}

noSecondShell('without a second shell file', { makeV2: () => {} });

noSecondShell('a second shell that cannot be read (index.html is a folder): the app still starts', {
  makeV2: (publicDir) => fs.mkdirSync(path.join(publicDir, 'v2', 'index.html'), { recursive: true }),
});

// ---- a fresh install: no stored setting ----
describe('a fresh install', () => {
  let s;
  before(async () => {
    s = await bootServer();
  });
  after(async () => {
    if (s) await stopServer(s);
  });

  it('a browser with no cookie gets the new screens; an older look is one ?ui= away', async () => {
    const res = await s.laptop('/');
    assert.ok(isV3(res.text), 'new screens');
    assert.ok(tokenOf(res.text), 'with its CSRF token');
    assert.ok(isV2((await s.laptop('/', s.withUi(2))).text));
    assert.ok(isV1((await s.laptop('/', s.withUi(1))).text));
  });
});

// ---- 3: the second shell is there ----
describe('with a second shell', () => {
  let s;
  before(async () => {
    layStub();
    s = await bootServer();
    assert.equal((await s.putSettings({ ui: { version: 1 } })).status, 200); // these cases start from the classic pages
  });
  after(async () => {
    try {
      if (s) await stopServer(s);
    } finally {
      removeStub();
    }
  });

  it('default: no cookie and the setting at 1 serve the first interface', async () => {
    const res = await s.laptop('/');
    assert.equal(res.status, 200);
    assert.ok(isV1(res.text), 'v1 shell');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.ok(tokenOf(res.text));
    assert.equal((await s.laptop('/index.html')).text, res.text);
  });

  it('GET /?ui=2 -> 303, Location exactly "/", the cookie, no-store; then / is the second shell with the same token', async () => {
    const v1 = await s.laptop('/');
    const res = await s.laptop('/?ui=2');
    assert.equal(res.status, 303);
    assert.equal(res.headers.location, '/');
    assert.equal(res.headers['set-cookie'].length, 1);
    assert.equal(res.headers['set-cookie'][0], `ui=2; ${FLAGS}`);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.raw.length, 0);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers[name.toLowerCase()], value, name);

    const v2 = await s.laptop('/', s.withUi(2));
    assert.equal(v2.status, 200);
    assert.ok(isV2(v2.text), 'v2 shell');
    assert.equal(v2.headers['cache-control'], 'no-store');
    assert.equal(tokenOf(v2.text), tokenOf(v1.text), 'one CSRF token for both shells');
    assert.ok(!v2.text.includes('__CSRF_TOKEN__'), 'the placeholder is replaced');
    assert.equal((await s.laptop('/index.html', s.withUi(2))).text, v2.text);
    // the token of the second shell works for a write
    assert.equal((await s.putSettings({}, tokenOf(v2.text))).status, 200);
  });

  it('GET /?ui=1 -> cookie 1 and the first shell, even when the setting says 2', async () => {
    const res = await s.laptop('/?ui=1');
    assert.equal(res.status, 303);
    assert.equal(res.headers['set-cookie'][0], `ui=1; ${FLAGS}`);
    assert.ok(isV1((await s.laptop('/', s.withUi(1))).text));
  });

  // 10 Nov: the desktop shortcut (scripts/start.ps1) signs the browser in through /launch?k=KEY and now says which interface it wants,
  // so the shortcut always opens the new one even when this browser's ui cookie is gone or was never set (the cookie of another browser does not count).
  it('GET /launch?k=KEY&ui=2 signs in AND sets the ui cookie; ui=1 sets 1; a bad value or none sets only the sign-in; a wrong key sets nothing', async () => {
    const key = s.cookie.slice('asm_session='.length);
    const cookies = (res) => (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]);
    const two = await s.call({ path: `/launch?k=${encodeURIComponent(key)}&ui=2` });
    assert.equal(two.status, 302);
    assert.equal(two.headers.location, '/');
    assert.deepEqual(cookies(two), [s.cookie, 'ui=2']);
    assert.ok(two.headers['set-cookie'].every((c) => c.includes('HttpOnly') && c.includes('SameSite=Strict')));
    assert.equal(two.headers['cache-control'], 'no-store');
    assert.deepEqual(cookies(await s.call({ path: `/launch?k=${encodeURIComponent(key)}&ui=1` })), [s.cookie, 'ui=1']);
    for (const bad of ['', '4', '2x', '../x', '%00']) {
      assert.deepEqual(cookies(await s.call({ path: `/launch?k=${encodeURIComponent(key)}&ui=${bad}` })), [s.cookie], `ui=${bad}`);
    }
    assert.deepEqual(cookies(await s.call({ path: `/launch?k=${encodeURIComponent(key)}` })), [s.cookie], 'no ui: the old behaviour');
    // what the launch link asks for counts, whatever this browser had chosen
    const from = async (had, asked) => cookies(await s.call({ path: `/launch?k=${encodeURIComponent(key)}&ui=${asked}`, headers: { Cookie: `ui=${had}` } }));
    for (const had of ['1', '2', '3', '4', '']) assert.deepEqual(await from(had, 2), [s.cookie, 'ui=2'], `had ${had}`);
    assert.deepEqual(await from('3', 1), [s.cookie, 'ui=1']);
    assert.deepEqual(await from('2', 3), [s.cookie, 'ui=3']);
    const wrong = await s.call({ path: '/launch?k=not-the-key&ui=2' });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.headers['set-cookie'], undefined);
    const crossSite = await s.call({ path: `/launch?k=${encodeURIComponent(key)}&ui=2`, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.deepEqual(cookies(crossSite), [s.cookie], 'a link from another site signs in but never switches');
    // and the next page really is the second shell with just those two cookies
    const next = await s.call({ path: '/', headers: { Cookie: `${s.cookie}; ui=2` } });
    assert.ok(isV2(next.text));
  });

  it('a bad value is ignored: the shell is served, no cookie is set', async () => {
    for (const value of ['4', '2x', '', '0', '../x', '%32', '2;3', 'true', ' 2']) {
      const res = await s.laptop(`/?ui=${encodeURIComponent(value)}`);
      assert.equal(res.status, 200, JSON.stringify(value));
      assert.ok(isV1(res.text), JSON.stringify(value));
      noSetCookie(res, JSON.stringify(value));
    }
    const raw = await s.laptop('/?ui=%zz');
    assert.ok([200, 400].includes(raw.status));
    noSetCookie(raw, '%zz');
  });

  it('a bad cookie is ignored: the setting decides', async () => {
    for (const value of ['4', '../x', '2x', '', 'abc']) assert.ok(isV1((await s.laptop('/', s.withUi(value))).text), JSON.stringify(value));
  });

  it('Location is constant: no user value in the redirect (no open redirect)', async () => {
    for (const q of ['/?ui=2&next=//evil.example', '/?ui=2&redirect=https://evil.example/x', '/?ui=1&Location=/x', '/?ui=2&ui=//evil.example']) {
      const res = await s.laptop(q);
      assert.equal(res.status, 303, q);
      assert.equal(res.headers.location, '/', q);
    }
  });

  it('Sec-Fetch-Site: a typed address, a bookmark or this site may switch; a link from another site may not', async () => {
    for (const site of [undefined, 'none', 'same-origin']) {
      const res = await s.laptop('/?ui=2', { headers: site === undefined ? {} : { 'Sec-Fetch-Site': site } });
      assert.equal(res.status, 303, String(site));
      assert.equal(res.headers['set-cookie'][0], `ui=2; ${FLAGS}`, String(site));
    }
    for (const site of ['cross-site', 'same-site', '', 'NONE', 'none, cross-site']) {
      const res = await s.laptop('/?ui=2', { headers: { 'Sec-Fetch-Site': site } });
      assert.equal(res.status, 200, JSON.stringify(site));
      assert.ok(isV1(res.text), 'the normal shell is served');
      noSetCookie(res, JSON.stringify(site));
    }
    // the same for ui=1, and a cookie the browser already has still works on such a request
    assert.equal((await s.laptop('/?ui=1', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 200);
    const withCookie = await s.laptop('/?ui=1', { headers: { 'Sec-Fetch-Site': 'cross-site', Cookie: `${s.cookie}; ui=2` } });
    assert.equal(withCookie.status, 200);
    assert.ok(isV2(withCookie.text), 'the ignored query does not undo the cookie');
    noSetCookie(withCookie, 'cross-site with a cookie');
  });

  it('only GET /: other methods and paths do not switch', async () => {
    const post = await s.call({ method: 'POST', path: '/?ui=2', headers: { Cookie: s.cookie, 'X-CSRF-Token': s.csrf, 'Content-Type': 'application/json' }, body: '{}' });
    noSetCookie(post, 'POST');
    assert.notEqual(post.status, 303);
    const other = await s.laptop('/index.html?ui=2');
    noSetCookie(other, '/index.html?ui=2');
    assert.notEqual(other.status, 303);
    const api = await s.laptop('/api/health?ui=2');
    noSetCookie(api, '/api/health?ui=2');
  });

  it('the switch is behind the guard: no session, no Set-Cookie', async () => {
    for (const headers of [{}, { Cookie: 'asm_session=wrong' }, { Cookie: 'ui=2' }]) {
      const res = await s.call({ path: '/?ui=2', headers });
      assert.equal(res.status, 401, JSON.stringify(headers));
      noSetCookie(res, JSON.stringify(headers));
      assert.ok(!res.text.includes('csrf-token'));
    }
    assert.equal((await s.call({ path: '/', headers: { Cookie: 'ui=2' } })).status, 401, 'a ui cookie alone opens nothing');
    const wrongHost = await s.call({ path: '/?ui=2', host: 'evil.example', headers: { Cookie: s.cookie } });
    assert.equal(wrongHost.status, 403);
    noSetCookie(wrongHost, 'bad host');
    const forwarded = await s.call({ path: '/?ui=2', headers: { Cookie: s.cookie, 'X-Forwarded-For': '100.64.0.7' } });
    assert.equal(forwarded.status, 403);
    noSetCookie(forwarded, 'forwarded');
  });

  it('an unpaired phone is sent to /pair before the switch; a paired phone gets Secure on the cookie', async () => {
    const unpaired = await s.call({ path: '/?ui=2', host: PHONE_HOST });
    assert.equal(unpaired.status, 302);
    assert.equal(unpaired.headers.location, '/pair');
    noSetCookie(unpaired, 'unpaired phone');

    const asLaptop = (method, p, body) => s.call({ method, path: p, headers: { Cookie: s.cookie, 'X-CSRF-Token': s.csrf, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const pairing = JSON.parse((await asLaptop('POST', '/api/phone/pairing', {})).text).data;
    const paired = await s.call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` }, body: `code=${encodeURIComponent(pairing.code)}` });
    assert.equal(paired.status, 303);
    const phoneCookie = String(paired.headers['set-cookie']).split(';')[0];
    assert.match(phoneCookie, new RegExp(`^${PHONE_COOKIE}=`));

    const res = await s.call({ path: '/?ui=2', host: PHONE_HOST, headers: { Cookie: phoneCookie } });
    assert.equal(res.status, 303);
    assert.equal(res.headers.location, '/');
    assert.equal(res.headers['set-cookie'][0], `ui=2; ${FLAGS}; Secure`);
    const shell = await s.call({ path: '/', host: PHONE_HOST, headers: { Cookie: `${phoneCookie}; ui=2` } });
    assert.ok(isV2(shell.text));
    // the laptop key does not open the phone name, and the phone key does not open the laptop
    assert.equal((await s.call({ path: '/?ui=2', host: PHONE_HOST, headers: { Cookie: s.cookie } })).status, 302);
    assert.equal((await s.call({ path: '/?ui=2', headers: { Cookie: phoneCookie } })).status, 401);
    // a phone cannot change the setting (checklist 14)
    const change = await s.call({ method: 'PUT', path: '/api/settings', host: PHONE_HOST, headers: { Cookie: phoneCookie, 'X-CSRF-Token': tokenOf(shell.text), Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ui: { version: 2 } }) });
    assert.equal(change.status, 403);
  });

  it('GET /v2/index.html is 404 in every spelling a Windows path accepts (the answer is decided by the real path)', async () => {
    const spellings = [
      '/v2/index.html', '/V2/Index.HTML', '/v2/INDEX.html',
      '/v2//index.html', '/v2/\\index.html', '/v2/index.html/',
      '/v2::$INDEX_ALLOCATION/index.html', '/v2:$I30:$INDEX_ALLOCATION/index.html',
      '/v2/INDEX~1.HTM', '/V2/INDEX~1.HTM',
      '/v2/index.html.', '/v2/index.html::$DATA', '/v2/', '/js/../v2/index.html',
    ];
    for (const p of spellings) {
      for (const extra of [s.withUi(2), {}]) {
        const res = await s.laptop(p, extra);
        assert.equal(res.status, 404, p);
        assert.ok(!res.text.includes('__CSRF_TOKEN__'), p);
        assert.ok(!res.text.includes('<html'), p);
      }
    }
    assert.equal((await s.call({ path: '/v2/index.html' })).status, 401, 'without a session it is refused by the guard');
  });

  it('the setting decides when the browser has no cookie; the cookie still wins', async () => {
    const settings = JSON.parse((await s.laptop('/api/settings')).text).data;
    assert.equal(settings.settings.ui.version, 1);
    assert.equal(settings.defaults.ui.version, 3);
    assert.equal((await s.putSettings({ ui: { version: 4 } })).status, 422, 'only 1, 2 or 3');
    assert.equal((await s.putSettings({ ui: { version: '2' } })).status, 422, 'a number, not text');
    try {
      assert.equal((await s.putSettings({ ui: { version: 2 } })).status, 200);
      assert.ok(isV2((await s.laptop('/')).text), 'no cookie: the setting');
      assert.ok(isV2((await s.laptop('/', s.withUi(2))).text));
      assert.ok(isV1((await s.laptop('/', s.withUi(1))).text), 'the browser that chose 1 keeps 1');
      assert.ok(isV2((await s.laptop('/', s.withUi('../x'))).text), 'a bad cookie: the setting');
    } finally {
      assert.equal((await s.putSettings({ ui: { version: 1 } })).status, 200);
    }
    assert.ok(isV1((await s.laptop('/')).text));
  });

  it('an unreadable ui.version setting serves the first interface (no 500), and a good cookie never needs it', async () => {
    assert.equal((await s.putSettings({})).status, 200, 'makes sure the settings row exists');
    const db = new DatabaseSync(path.join(s.dataDir, 'app.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    const saved = db.prepare("SELECT value_json FROM settings WHERE key = 'app'").get().value_json;
    try {
      db.prepare("UPDATE settings SET value_json = ? WHERE key = 'app'").run('{ this is not json');
      const res = await s.laptop('/');
      assert.equal(res.status, 200, 'the shell is still served');
      assert.ok(isV1(res.text), 'the first interface');
      assert.ok(isV1((await s.laptop('/', s.withUi('../x'))).text), 'a bad cookie falls back to the setting, which is unreadable: the first interface');
      assert.ok(isV2((await s.laptop('/', s.withUi(2))).text), 'a good cookie decides without reading the setting');
    } finally {
      db.prepare("UPDATE settings SET value_json = ? WHERE key = 'app'").run(saved);
      db.close();
    }
    assert.ok(isV1((await s.laptop('/')).text), 'readable again');
  });

  it('static wiring: public/ files are tagged and gzipped, the shell and data/ are not', async () => {
    const js = await s.laptop('/js/app.js', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(js.status, 200);
    assert.equal(js.headers['content-encoding'], 'gzip');
    assert.match(js.headers.etag, /^W\/"\d+-[\d.]+-gz"$/);
    assert.match(js.headers.vary, /Accept-Encoding/);
    const size = fs.statSync(path.join(root, 'public', 'js', 'app.js')).size;
    assert.equal(zlib.gunzipSync(js.raw).length, size);
    // a repeat load with the tag is a 304 with an empty body (static code needs no session)
    const again = await s.call({ path: '/js/app.js', headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': js.headers.etag } });
    assert.equal(again.status, 304);
    assert.equal(again.raw.length, 0);
    assert.equal(again.headers['cache-control'], 'no-cache');

    for (const p of ['/', '/index.html']) {
      const shell = await s.laptop(p, { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': '*' } });
      assert.equal(shell.status, 200, p);
      assert.equal(shell.headers.etag, undefined, p);
      assert.equal(shell.headers['content-encoding'], undefined, p);
      assert.equal(shell.headers['cache-control'], 'no-store', p);
    }
    const api = await s.laptop('/api/health', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': '*' } });
    assert.equal(api.headers.etag, undefined);
    assert.equal(api.headers['content-encoding'], undefined);
    assert.equal(api.headers['cache-control'], 'no-store');

    const note = path.join(s.dataDir, 'exports', 'note.json');
    fs.mkdirSync(path.dirname(note), { recursive: true });
    fs.writeFileSync(note, JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ i }))));
    const dataFile = await s.laptop('/files/exports/note.json', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': '*' } });
    assert.equal(dataFile.status, 200);
    assert.equal(dataFile.headers['content-encoding'], undefined);
    assert.equal(dataFile.headers.etag, undefined);
    assert.equal(dataFile.headers['accept-ranges'], 'bytes');
  });
});
