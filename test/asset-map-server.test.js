// /b/<hash>/... on the real server, on an empty scratch database (never the live app): the same file as the plain path, kept for
// good under the right hash, and no rule of the server passed by.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import zlib from 'node:zlib';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { startW32Server } from './v5-w32-server-helper.mjs';

const KEEP = 'public, max-age=31536000, immutable';
ensureDataDirs();
openDatabase(paths.db).close();

/** A request with its path exactly as written (fetch would tidy it first). */
const ask = (base, route, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(base);
  const req = http.request({ hostname, port, method, path: route, headers }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => {
      const raw = Buffer.concat(chunks);
      const body = res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(raw) : raw;
      resolve({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8') });
    });
  });
  req.on('error', reject);
  req.end();
});

const signedIn = (server, extra = '') => ({ Cookie: `asm_session=${server.key}${extra}` });
const shellOf = (server) => ask(server.base, '/', { headers: signedIn(server, '; ui=3') });

test('the v5 shell names /b/<hash>/ files, kept for good; no rule of the server is passed by', async (t) => {
  const server = await startW32Server(t);
  const headers = signedIn(server);
  const get = (route, extra = {}) => ask(server.base, route, { headers: { ...headers, ...extra } });
  const shell = await shellOf(server);
  assert.equal(shell.status, 200);
  assert.equal(shell.headers['cache-control'], 'no-store', 'the page itself is asked every time');
  const hash = shell.text.match(/src="\/b\/([0-9a-f]{12})\/v5\/app\.js"/)?.[1];
  assert.ok(hash, 'the shell names the app under a hash');
  assert.doesNotMatch(shell.text, /__CSRF_TOKEN__/);

  await t.test('every file the shell names is the same file as its plain path, kept for good', async () => {
    const named = [...shell.text.matchAll(/(?:href|src)="(\/b\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(named.length > 100, `${named.length} files named`);
    for (const url of named) {
      const res = await get(url);
      assert.equal(res.status, 200, url);
      assert.equal(res.headers['cache-control'], KEEP, url);
      assert.ok(res.body.equals(fs.readFileSync(path.join('public', url.slice(`/b/${hash}`.length)))), url);
    }
  });

  await t.test('gzip and 304 work as on the plain path, and the plain path is as it was', async () => {
    const zipped = await get(`/b/${hash}/v5/app.js`, { 'Accept-Encoding': 'gzip' });
    assert.equal(zipped.headers['content-encoding'], 'gzip');
    assert.equal(zipped.headers['cache-control'], KEEP);
    const again = await get(`/b/${hash}/v5/app.js`, { 'Accept-Encoding': 'gzip', 'If-None-Match': zipped.headers.etag });
    assert.equal(again.status, 304);
    assert.equal(again.headers['cache-control'], KEEP);
    const plain = await get('/v5/app.js');
    assert.equal(plain.status, 200);
    assert.equal(plain.headers['cache-control'], 'no-cache');
    assert.ok(plain.body.equals(zipped.body));
  });

  await t.test('an old hash (a tab that was open during an update) gets the file, to be asked again each time', async () => {
    for (const url of ['/b/000000000000/v5/app.js', '/b/x/v2/core/dom.js', `/b/${hash}x/v5/app.js`]) {
      const res = await get(url);
      assert.equal(res.status, 200, url);
      assert.equal(res.headers['cache-control'], 'no-cache', url);
    }
  });

  await t.test('anything else under /b/ is a 404 that is not kept', async () => {
    for (const url of [
      `/b/${hash}/api/health`, '/b/x/api/health', '/b/x/api/settings', '/b/x/files/media/a.mp4', '/b/x/css/app.css', '/b/x/launch', '/b/x/pair',
      `/b/${hash}/v5/index.html`, '/b/x/v5/index.html', '/b/x/v5/INDEX.HTML', '/b/x/v5/index.html.', '/b/x/v5/index.html::$DATA', '/b/x/v5/INDEX~1.HTM',
      '/b/x/v2/index.html', '/b/x/index.html', '/b/x/v5/', '/b/x/v5', `/b/${hash}/v5/no-such-file.js`,
      '/b/x/v5%2fapp.js', '/b/x/v5/%2e%2e/%2e%2e/api/health', '/b/x/v5/..%2f..%2fapi/health', '/b/x/v5/%2e%2e%5capp.db', '/b/x/v5/app%2ejs',
    ]) {
      const res = await get(url);
      assert.equal(res.status, 404, url);
      assert.equal(res.headers['cache-control'], 'no-store', url);
      assert.ok(!res.text.includes('<html'), url);
    }
  });

  await t.test('two slashes and nothing else are no address: a plain 404, not a fault of the app', async () => {
    for (const url of ['//', '///', '//?x=1', '//:8']) {
      const res = await get(url);
      assert.equal(res.status, 404, url);
      assert.equal(res.headers['cache-control'], 'no-store', url);
    }
  });

  await t.test('only GET', async () => {
    for (const method of ['HEAD', 'POST', 'PUT', 'DELETE']) {
      assert.equal((await ask(server.base, `/b/${hash}/v5/app.js`, { method, headers })).status, 404, method);
    }
  });

  await t.test('the guard sees the plain path: no session, no file (public code as before); a foreign Host, nothing', async () => {
    const bare = await ask(server.base, `/b/${hash}/v5/app.js`);
    assert.equal(bare.status, (await ask(server.base, '/v5/app.js')).status);
    assert.equal(bare.status, 401);
    assert.equal(bare.headers['cache-control'], 'no-store');
    assert.equal((await ask(server.base, `/b/${hash}/js/app.js`)).status, 200);
    assert.equal((await ask(server.base, `/b/${hash}/v5/app.js`, { headers: { ...headers, Host: 'evil.example' } })).status, 403);
    assert.equal((await ask(server.base, `/b/${hash}/js/app.js`, { headers: { Host: 'evil.example' } })).status, 403);
  });
});

test('a file that changes while the app runs is sent, but not kept under the hash made before', async (t) => {
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-public-live-'));
  t.after(() => fs.rmSync(publicDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const name of ['index.html', 'v5', 'v2', 'js']) fs.cpSync(path.join('public', name), path.join(publicDir, name), { recursive: true });
  const server = await startW32Server(t, { publicDir });
  const hash = (await shellOf(server)).text.match(/src="\/b\/([0-9a-f]{12})\/v5\/app\.js"/)[1];
  const cacheOf = async (name) => {
    const res = await ask(server.base, `/b/${hash}/v5/core/${name}`, { headers: signedIn(server) });
    assert.equal(res.status, 200, name);
    return res.headers['cache-control'];
  };
  assert.equal(await cacheOf('press-guard.js'), KEEP);
  fs.writeFileSync(path.join(publicDir, 'v5/core/press-guard.js'), 'export const half = ('); // as an update leaves it for a moment
  assert.equal(await cacheOf('press-guard.js'), 'no-cache');
  fs.writeFileSync(path.join(publicDir, 'v5/core/new-one.js'), 'export {};');
  assert.equal(await cacheOf('new-one.js'), 'no-cache');
  assert.equal(await cacheOf('router.js'), KEEP, 'the other files are kept as before');
});

test('the list of files is made soon after a start, not at the first open (that open waited up to 2.6 s for it)', async (t) => {
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-public-warm-'));
  t.after(() => fs.rmSync(publicDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const name of ['index.html', 'v5', 'v2', 'js']) fs.cpSync(path.join('public', name), path.join(publicDir, name), { recursive: true });
  const server = await startW32Server(t, { publicDir });
  await sleep(5500);
  assert.equal((await ask(server.base, '/api/health', { headers: signedIn(server) })).status, 200); // answered only when the list is done
  fs.writeFileSync(path.join(publicDir, 'v5/core/press-guard.js'), 'export {};'); // so a list made from here on would hold it as it is now
  const hash = (await shellOf(server)).text.match(/src="\/b\/([0-9a-f]{12})\/v5\/app\.js"/)[1];
  const res = await ask(server.base, `/b/${hash}/v5/core/press-guard.js`, { headers: signedIn(server) });
  assert.equal(res.headers['cache-control'], 'no-cache', 'the hash is older than this change: it was made before the first open');
});

test('ASM_PLAIN_ASSETS=1: the shell is the file as it is, and an open tab with /b/ addresses still works', async (t) => {
  process.env.ASM_PLAIN_ASSETS = '1';
  let server;
  try {
    server = await startW32Server(t);
  } finally {
    delete process.env.ASM_PLAIN_ASSETS;
  }
  const shell = await shellOf(server);
  const token = shell.text.match(/name="csrf-token" content="([^"]+)"/)[1];
  assert.equal(shell.text.replace(token, '__CSRF_TOKEN__'), fs.readFileSync('public/v5/index.html', 'utf8'));
  const res = await ask(server.base, '/b/000000000000/v5/app.js', { headers: signedIn(server) });
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-cache');
});
