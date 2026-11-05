// R4-V2 F1 (P1 server half): the ui.version switch on the real server (a child process with its own data folder).
// Needs the packages (zod) -> runs in the integration worktree. Also checks the shell and static wiring of src/server.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PHONE_COOKIE } from '../src/web/phone.js';
import { SECURITY_HEADERS } from '../src/web/http.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 19500 + Math.floor(Math.random() * 400) * 2;
const PHONE_HOST = 'laptop.tail0uiswitch.ts.net';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-ui-switch-'));
const FLAGS = 'Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict';
let child;
let laptopCookie;
let csrf;

// The v2 shell (public/v2/index.html) is the shell package's file. When it is not there yet this test lays a minimal one,
// before the server starts, and takes it away again; a real file is never touched.
const v2Dir = path.join(root, 'public', 'v2');
const v2File = path.join(v2Dir, 'index.html');
const stub = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="csrf-token" content="__CSRF_TOKEN__"><title>Second interface</title><link rel="stylesheet" href="/v2/css/v2.css"></head><body></body></html>';
let laidDir = false;
let laidFile = false;

const isV2 = (html) => html.includes('/v2/');
const isV1 = (html) => html.includes('/css/app.css') && !html.includes('/v2/');
const tokenOf = (html) => html.match(/name="csrf-token" content="([^"]+)"/)?.[1];

function call({ method = 'GET', path: p, host = `127.0.0.1:${port}`, headers = {}, body }) {
  return new Promise((resolve, reject) => {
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
}
const laptop = (p, extra = {}) => call({ path: p, ...extra, headers: { Cookie: laptopCookie, ...(extra.headers ?? {}) } });
const withUi = (value) => ({ headers: { Cookie: `${laptopCookie}; ui=${value}` } });
const noSetCookie = (res, why) => assert.equal(res.headers['set-cookie'], undefined, why);

test.before(async () => {
  if (!fs.existsSync(v2File)) {
    if (!fs.existsSync(v2Dir)) {
      fs.mkdirSync(v2Dir);
      laidDir = true;
    }
    fs.writeFileSync(v2File, stub, { flag: 'wx' });
    laidFile = true;
  }
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: root,
    env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir, ASM_NO_WORKER: '1', ASM_PHONE_HOST: PHONE_HOST, ASM_TAILSCALE_EXE: path.join(dataDir, 'no-tailscale.exe') },
    stdio: 'ignore',
  });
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
  laptopCookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  csrf = tokenOf((await laptop('/')).text);
});

test.after(async () => {
  try {
    await call({ method: 'POST', path: '/api/ops/shutdown', headers: { Cookie: laptopCookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' }, body: '{}' });
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child?.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    if (laidFile) fs.rmSync(v2File, { force: true });
    if (laidDir) fs.rmSync(v2Dir, { recursive: true, force: true });
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows may hold the database briefly
    }
  }
});

test('default: no cookie and the setting at 1 serve the first interface', async () => {
  const res = await laptop('/');
  assert.equal(res.status, 200);
  assert.ok(isV1(res.text), 'v1 shell');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.ok(tokenOf(res.text));
  assert.equal((await laptop('/index.html')).text, res.text);
});

test('GET /?ui=2 -> 303, Location exactly "/", the cookie, no-store; then / is the second shell with the same token', async () => {
  const v1 = await laptop('/');
  const res = await laptop('/?ui=2');
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/');
  assert.equal(res.headers['set-cookie'].length, 1);
  assert.equal(res.headers['set-cookie'][0], `ui=2; ${FLAGS}`);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.raw.length, 0);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers[name.toLowerCase()], value, name);

  const v2 = await laptop('/', withUi(2));
  assert.equal(v2.status, 200);
  assert.ok(isV2(v2.text), 'v2 shell');
  assert.equal(v2.headers['cache-control'], 'no-store');
  assert.equal(tokenOf(v2.text), tokenOf(v1.text), 'one CSRF token for both shells');
  assert.ok(!v2.text.includes('__CSRF_TOKEN__'), 'the placeholder is replaced');
  assert.equal((await laptop('/index.html', withUi(2))).text, v2.text);
  // the token of the second shell works for a write
  const write = await call({ method: 'PUT', path: '/api/settings', headers: { Cookie: laptopCookie, 'X-CSRF-Token': tokenOf(v2.text), 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(write.status, 200);
});

test('GET /?ui=1 -> cookie 1 and the first shell, even when the setting says 2', async () => {
  const res = await laptop('/?ui=1');
  assert.equal(res.status, 303);
  assert.equal(res.headers['set-cookie'][0], `ui=1; ${FLAGS}`);
  assert.ok(isV1((await laptop('/', withUi(1))).text));
});

test('a bad value is ignored: the shell is served, no cookie is set', async () => {
  for (const value of ['3', '2x', '', '0', '../x', '%32', '2;3', 'true', ' 2']) {
    const res = await laptop(`/?ui=${encodeURIComponent(value)}`);
    assert.equal(res.status, 200, JSON.stringify(value));
    assert.ok(isV1(res.text), JSON.stringify(value));
    noSetCookie(res, JSON.stringify(value));
  }
  const raw = await laptop('/?ui=%zz');
  assert.ok([200, 400].includes(raw.status));
  noSetCookie(raw, '%zz');
});

test('a bad cookie is ignored: the setting decides', async () => {
  for (const value of ['3', '../x', '2x', '', 'abc']) assert.ok(isV1((await laptop('/', withUi(value))).text), JSON.stringify(value));
});

test('Location is constant: no user value in the redirect (no open redirect)', async () => {
  for (const q of ['/?ui=2&next=//evil.example', '/?ui=2&redirect=https://evil.example/x', '/?ui=1&Location=/x', '/?ui=2&ui=//evil.example']) {
    const res = await laptop(q);
    assert.equal(res.status, 303, q);
    assert.equal(res.headers.location, '/', q);
  }
});

test('only GET /: other methods and paths do not switch', async () => {
  const post = await call({ method: 'POST', path: '/?ui=2', headers: { Cookie: laptopCookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' }, body: '{}' });
  noSetCookie(post, 'POST');
  assert.notEqual(post.status, 303);
  const other = await laptop('/index.html?ui=2');
  noSetCookie(other, '/index.html?ui=2');
  assert.notEqual(other.status, 303);
  const api = await laptop('/api/health?ui=2');
  noSetCookie(api, '/api/health?ui=2');
});

test('the switch is behind the guard: no session, no Set-Cookie', async () => {
  for (const headers of [{}, { Cookie: 'asm_session=wrong' }, { Cookie: 'ui=2' }]) {
    const res = await call({ path: '/?ui=2', headers });
    assert.equal(res.status, 401, JSON.stringify(headers));
    noSetCookie(res, JSON.stringify(headers));
    assert.ok(!res.text.includes('csrf-token'));
  }
  assert.equal((await call({ path: '/', headers: { Cookie: 'ui=2' } })).status, 401, 'a ui cookie alone opens nothing');
  const wrongHost = await call({ path: '/?ui=2', host: 'evil.example', headers: { Cookie: laptopCookie } });
  assert.equal(wrongHost.status, 403);
  noSetCookie(wrongHost, 'bad host');
  const forwarded = await call({ path: '/?ui=2', headers: { Cookie: laptopCookie, 'X-Forwarded-For': '100.64.0.7' } });
  assert.equal(forwarded.status, 403);
  noSetCookie(forwarded, 'forwarded');
});

test('an unpaired phone is sent to /pair before the switch; a paired phone gets Secure on the cookie', async () => {
  const unpaired = await call({ path: '/?ui=2', host: PHONE_HOST });
  assert.equal(unpaired.status, 302);
  assert.equal(unpaired.headers.location, '/pair');
  noSetCookie(unpaired, 'unpaired phone');

  const asLaptop = (method, p, body) => call({ method, path: p, headers: { Cookie: laptopCookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const pairing = JSON.parse((await asLaptop('POST', '/api/phone/pairing', {})).text).data;
  const paired = await call({ method: 'POST', path: '/pair', host: PHONE_HOST, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${PHONE_HOST}` }, body: `code=${encodeURIComponent(pairing.code)}` });
  assert.equal(paired.status, 303);
  const phoneCookie = String(paired.headers['set-cookie']).split(';')[0];
  assert.match(phoneCookie, new RegExp(`^${PHONE_COOKIE}=`));

  const res = await call({ path: '/?ui=2', host: PHONE_HOST, headers: { Cookie: phoneCookie } });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/');
  assert.equal(res.headers['set-cookie'][0], `ui=2; ${FLAGS}; Secure`);
  const shell = await call({ path: '/', host: PHONE_HOST, headers: { Cookie: `${phoneCookie}; ui=2` } });
  assert.ok(isV2(shell.text));
  // the laptop key does not open the phone name, and the phone key does not open the laptop
  assert.equal((await call({ path: '/?ui=2', host: PHONE_HOST, headers: { Cookie: laptopCookie } })).status, 302);
  assert.equal((await call({ path: '/?ui=2', headers: { Cookie: phoneCookie } })).status, 401);
  // a phone cannot change the setting (checklist 14)
  const change = await call({ method: 'PUT', path: '/api/settings', host: PHONE_HOST, headers: { Cookie: phoneCookie, 'X-CSRF-Token': tokenOf(shell.text), Origin: `https://${PHONE_HOST}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ui: { version: 2 } }) });
  assert.equal(change.status, 403);
});

test('GET /v2/index.html is 404 (the raw file carries the placeholder), in any spelling', async () => {
  for (const p of ['/v2/index.html', '/V2/Index.HTML', '/v2/INDEX.html', '/v2/index.html.', '/v2/index.html::$DATA', '/v2/']) {
    const res = await laptop(p, withUi(2));
    assert.equal(res.status, 404, p);
    assert.ok(!res.text.includes('__CSRF_TOKEN__'), p);
    assert.ok(!res.text.includes('<html'), p);
  }
  assert.equal((await call({ path: '/v2/index.html' })).status, 401, 'without a session it is refused by the guard');
});

test('the setting decides when the browser has no cookie; the cookie still wins', async () => {
  const settings = JSON.parse((await laptop('/api/settings')).text).data;
  assert.equal(settings.settings.ui.version, 1);
  assert.equal(settings.defaults.ui.version, 1);
  const put = (version) => call({ method: 'PUT', path: '/api/settings', headers: { Cookie: laptopCookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ ui: { version } }) });
  assert.equal((await put(3)).status, 422, 'only 1 or 2');
  assert.equal((await put('2')).status, 422, 'a number, not text');
  try {
    assert.equal((await put(2)).status, 200);
    assert.ok(isV2((await laptop('/')).text), 'no cookie: the setting');
    assert.ok(isV2((await laptop('/', withUi(2))).text));
    assert.ok(isV1((await laptop('/', withUi(1))).text), 'the browser that chose 1 keeps 1');
    assert.ok(isV2((await laptop('/', withUi('../x'))).text), 'a bad cookie: the setting');
  } finally {
    assert.equal((await put(1)).status, 200);
  }
  assert.ok(isV1((await laptop('/')).text));
});

test('static wiring: public/ files are tagged and gzipped, the shell and data/ are not', async () => {
  const js = await laptop('/js/app.js', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(js.status, 200);
  assert.equal(js.headers['content-encoding'], 'gzip');
  assert.match(js.headers.etag, /^W\/"\d+-[\d.]+-gz"$/);
  assert.match(js.headers.vary, /Accept-Encoding/);
  const size = fs.statSync(path.join(root, 'public', 'js', 'app.js')).size;
  assert.equal(zlib.gunzipSync(js.raw).length, size);
  // a repeat load with the tag is a 304 with an empty body (static code needs no session)
  const again = await call({ path: '/js/app.js', headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': js.headers.etag } });
  assert.equal(again.status, 304);
  assert.equal(again.raw.length, 0);
  assert.equal(again.headers['cache-control'], 'no-cache');

  for (const p of ['/', '/index.html']) {
    const shell = await laptop(p, { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': '*' } });
    assert.equal(shell.status, 200, p);
    assert.equal(shell.headers.etag, undefined, p);
    assert.equal(shell.headers['content-encoding'], undefined, p);
    assert.equal(shell.headers['cache-control'], 'no-store', p);
  }
  const api = await laptop('/api/health', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': '*' } });
  assert.equal(api.headers.etag, undefined);
  assert.equal(api.headers['content-encoding'], undefined);
  assert.equal(api.headers['cache-control'], 'no-store');

  const note = path.join(dataDir, 'exports', 'note.json');
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ i }))));
  const dataFile = await laptop('/files/exports/note.json', { headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': '*' } });
  assert.equal(dataFile.status, 200);
  assert.equal(dataFile.headers['content-encoding'], undefined);
  assert.equal(dataFile.headers.etag, undefined);
  assert.equal(dataFile.headers['accept-ranges'], 'bytes');
});
