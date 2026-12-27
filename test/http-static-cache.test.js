// R4-V2 F1 (P0.5): gzip + ETag for the files under public/ only (src/web/http.js serveFile, { compress: true }).
// Dependency-free: a fixture server wired like src/server.js (shell through send(), public/ with compress, data/ without).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { SECURITY_HEADERS, acceptsGzip, createGzipCache, send, serveFile, weakEtag } from '../src/web/http.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-static-cache-'));
const pub = path.join(tmp, 'public');
const data = path.join(tmp, 'data');
const outside = path.join(tmp, 'outside');
const warnings = [];
const log = { warn: (message, extra) => warnings.push({ message, extra }) };
const KEPT = 'public, max-age=60, immutable';
const NOT_FOUND = { ok: false, data: null, error: { code: 'not_found', message: 'Unknown endpoint' } };

const write = (root, rel, content) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};
const jsText = 'export const greeting = "hello hello hello";\n'.repeat(900);
const cssText = '.card { color: #123456; padding: 8px; }\n'.repeat(500);
const random = (n) => crypto.randomBytes(n);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), random(3000)]);
const files = {
  js: write(pub, 'js/app.js', jsText),
  css: write(pub, 'css/app.css', cssText),
  json: write(pub, 'config/list.json', JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ id: i, name: 'row' })))),
  svg: write(pub, 'img/logo.svg', `<svg xmlns="http://www.w3.org/2000/svg">${'<rect width="1" height="1"/>'.repeat(300)}</svg>`),
  woff2: write(pub, 'fonts/Inter-400.woff2', random(4096)),
  ttf: write(pub, 'fonts/Inter.ttf', random(4096)),
  png: write(pub, 'img/icon.png', png),
  mp4: write(pub, 'media/clip.mp4', random(30000)),
  html: write(pub, 'other.html', '<p>hello hello hello</p>'.repeat(200)),
  big: write(pub, 'js/big.js', 'x'.repeat(1_100_000)),
  mjs: write(pub, 'js/mod.mjs', 'export const mod = "module module module";\n'.repeat(100)),
  map: write(pub, 'js/app.js.map', JSON.stringify({ version: 3, sources: Array.from({ length: 100 }, (_, i) => `src/file${i}.js`) })),
  dataMp4: write(data, 'render/final.mp4', random(20000)),
  dataJs: write(data, 'render/notes.js', jsText),
  dataJson: write(data, 'render/notes.json', JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ i })))),
  secret: write(outside, 'secret.txt', 'top secret '.repeat(100)),
};
let junctionMade = false;
try {
  fs.symlinkSync(outside, path.join(pub, 'link'), 'junction');
  junctionMade = true;
} catch {
  // some machines refuse links; the junction case is then reported as skipped
}

let server;
let port;
before(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      // wired like src/server.js
      if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, '<!doctype html><meta name="csrf-token" content="t0ken">', { 'Content-Type': 'text/html; charset=utf-8' });
      if (url.pathname === '/escape') return serveFile(req, res, path.join(pub, '..', 'outside', 'secret.txt'), pub, { compress: true, log });
      if (url.pathname === '/escape-dotdot') return serveFile(req, res, path.join(pub, 'js', '..', '..', 'outside', 'secret.txt'), pub, { compress: true, log });
      if (url.pathname.startsWith('/files/')) return serveFile(req, res, path.join(data, decodeURIComponent(url.pathname.slice('/files/'.length))), data);
      if (url.pathname.startsWith('/kept/')) return serveFile(req, res, path.join(pub, url.pathname.slice('/kept/'.length)), pub, { compress: true, log, cache: KEPT });
      return serveFile(req, res, path.join(pub, url.pathname), pub, { compress: true, log });
    } catch (err) {
      return send(res, 500, { ok: false, error: String(err?.message) });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  // remove the junction itself first (never its target)
  if (junctionMade) {
    try {
      fs.unlinkSync(path.join(pub, 'link'));
    } catch {
      fs.rmdirSync(path.join(pub, 'link'));
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function get(p, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}
const GZIP = { 'Accept-Encoding': 'gzip, deflate' };
const tagOf = (file, gz = false) => weakEtag(fs.statSync(file), gz);
const securityKept = (res) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers[name.toLowerCase()], value, `${name} is kept`);
};

test('1. a public text file carries a weak ETag W/"<size>-<mtimeMs>"', async () => {
  const st = fs.statSync(files.js);
  const res = await get('/js/app.js');
  assert.equal(res.status, 200);
  assert.equal(res.headers.etag, `W/"${st.size}-${st.mtimeMs}"`);
  assert.equal(res.headers['cache-control'], 'no-cache');
  assert.equal(res.headers['content-length'], String(st.size));
  assert.equal(res.headers['content-encoding'], undefined, 'no Accept-Encoding, no compression');
  assert.equal(res.headers['accept-ranges'], 'bytes', 'an identity response still takes ranges');
  assert.match(res.headers.vary, /Accept-Encoding/);
  assert.equal(res.body.toString('utf8'), jsText);
  securityKept(res);
  assert.match(res.headers.etag, /^W\/"\d+-[\d.]+"$/, 'digits only: no path or inode inside the tag');
});

test('2. a matching If-None-Match gives 304, empty body, security headers and no-cache', async () => {
  const etag = tagOf(files.css);
  for (const header of [etag, '*', `"other", ${etag}`, `  ${etag}  `]) {
    const res = await get('/css/app.css', { headers: { 'If-None-Match': header } });
    assert.equal(res.status, 304, header);
    assert.equal(res.body.length, 0);
    assert.equal(res.headers['cache-control'], 'no-cache');
    assert.equal(res.headers.etag, etag);
    assert.equal(res.headers['content-length'], undefined);
    securityKept(res);
  }
  // not an exact match: a normal 200
  for (const header of [`W/"1-1"`, etag.slice(2), `${etag}x`, '']) {
    assert.equal((await get('/css/app.css', { headers: { 'If-None-Match': header } })).status, 200, JSON.stringify(header));
  }
});

test('2b. a changed file gets a new ETag and new content (nothing stale is served)', async () => {
  const file = write(pub, 'js/changing.js', 'let a = 1;\n'.repeat(200));
  const first = await get('/js/changing.js', { headers: GZIP });
  assert.equal(zlib.gunzipSync(first.body).toString('utf8'), 'let a = 1;\n'.repeat(200));
  write(pub, 'js/changing.js', 'let b = 22;\n'.repeat(300));
  const second = await get('/js/changing.js', { headers: { ...GZIP, 'If-None-Match': first.headers.etag } });
  assert.equal(second.status, 200, 'the old tag no longer matches');
  assert.notEqual(second.headers.etag, first.headers.etag);
  assert.equal(zlib.gunzipSync(second.body).toString('utf8'), 'let b = 22;\n'.repeat(300));
  fs.rmSync(file);
});

test('2c. the same size with a newer mtime is a new file: new body, new ETag (the cache checks the mtime)', async () => {
  const file = write(pub, 'js/same-size.js', 'let a = 1;\n'.repeat(200));
  const t0 = fs.statSync(file).mtimeMs;
  const first = await get('/js/same-size.js', { headers: GZIP });
  assert.equal(zlib.gunzipSync(first.body).toString('utf8'), 'let a = 1;\n'.repeat(200));
  write(pub, 'js/same-size.js', 'let b = 2;\n'.repeat(200)); // the same number of bytes
  assert.equal(fs.statSync(file).size, Buffer.byteLength('let a = 1;\n'.repeat(200)));
  const later = new Date(t0 + 5000);
  fs.utimesSync(file, later, later);
  const second = await get('/js/same-size.js', { headers: { ...GZIP, 'If-None-Match': first.headers.etag } });
  assert.equal(second.status, 200, 'the old tag does not match');
  assert.notEqual(second.headers.etag, first.headers.etag);
  assert.equal(zlib.gunzipSync(second.body).toString('utf8'), 'let b = 2;\n'.repeat(200), 'the new content, not the kept old copy');
  assert.equal((await get('/js/same-size.js')).body.toString('utf8'), 'let b = 2;\n'.repeat(200), 'the plain variant follows the file too');
  fs.rmSync(file);
});

test('2d. two requests compress a file once (the second one is served from the kept copy)', async () => {
  write(pub, 'js/once.js', 'const once = 1;\n'.repeat(300));
  const original = zlib.gzipSync;
  let calls = 0;
  zlib.gzipSync = (...args) => { calls += 1; return original(...args); };
  try {
    const first = await get('/js/once.js', { headers: GZIP });
    const second = await get('/js/once.js', { headers: GZIP });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(second.body, first.body);
    assert.equal(calls, 1, 'gzipSync ran once for two requests');
    const head = await get('/js/once.js', { method: 'HEAD', headers: GZIP });
    assert.equal(head.headers['content-length'], String(first.body.length));
    assert.equal(calls, 1, 'and a HEAD does not compress again either');
  } finally {
    zlib.gzipSync = original;
  }
  fs.rmSync(path.join(pub, 'js/once.js'));
});

test('3. Accept-Encoding gzip: Content-Encoding gzip, Vary, Content-Length = compressed length, no Accept-Ranges', async () => {
  for (const [p, file, text] of [['/js/app.js', files.js, jsText], ['/css/app.css', files.css, cssText]]) {
    const res = await get(p, { headers: GZIP });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], 'gzip');
    assert.match(res.headers.vary, /Accept-Encoding/);
    assert.equal(res.headers['content-length'], String(res.body.length));
    assert.ok(res.body.length < Buffer.byteLength(text) / 3, 'it really is smaller');
    assert.equal(res.headers['accept-ranges'], undefined);
    assert.equal(res.headers.etag, tagOf(file, true));
    assert.match(res.headers.etag, /^W\/"\d+-[\d.]+-gz"$/);
    assert.equal(res.headers['cache-control'], 'no-cache');
    assert.match(res.headers['content-type'], /charset=utf-8/);
    assert.equal(zlib.gunzipSync(res.body).toString('utf8'), text);
    securityKept(res);
  }
  // the compressed variant revalidates with its own tag, and keeps Vary on the 304
  const again = await get('/js/app.js', { headers: { ...GZIP, 'If-None-Match': tagOf(files.js, true) } });
  assert.equal(again.status, 304);
  assert.match(again.headers.vary, /Accept-Encoding/);
  assert.equal(again.body.length, 0);
  // the identity tag does not match the compressed variant
  assert.equal((await get('/js/app.js', { headers: { ...GZIP, 'If-None-Match': tagOf(files.js) } })).status, 200);
  // json and svg are on the list too
  for (const p of ['/config/list.json', '/img/logo.svg']) assert.equal((await get(p, { headers: GZIP })).headers['content-encoding'], 'gzip', p);
});

test('4. gzip;q=0 and friends: identity, with Vary and the identity tag', async () => {
  for (const enc of ['gzip;q=0', 'gzip; q=0.0', 'identity', '*;q=0', 'br', 'deflate', '']) {
    const res = await get('/js/app.js', { headers: { 'Accept-Encoding': enc } });
    assert.equal(res.status, 200, enc);
    assert.equal(res.headers['content-encoding'], undefined, enc);
    assert.equal(res.headers['content-length'], String(Buffer.byteLength(jsText)), enc);
    assert.match(res.headers.vary, /Accept-Encoding/, enc);
    assert.equal(res.headers.etag, tagOf(files.js), enc);
  }
  for (const enc of ['gzip', 'GZIP', 'br, gzip;q=0.5', '*', 'deflate, *;q=0.3', '*;q=0, gzip']) {
    assert.equal((await get('/js/app.js', { headers: { 'Accept-Encoding': enc } })).headers['content-encoding'], 'gzip', enc);
  }
});

test('4b. acceptsGzip parses q-values and never trusts a malformed one', () => {
  assert.equal(acceptsGzip('gzip'), true);
  assert.equal(acceptsGzip('gzip, deflate, br'), true);
  assert.equal(acceptsGzip('gzip;q=1'), true);
  assert.equal(acceptsGzip('gzip;q=0.001'), true);
  assert.equal(acceptsGzip('gzip;q=0'), false);
  assert.equal(acceptsGzip('gzip;q=0.000'), false);
  assert.equal(acceptsGzip('gzip;q=abc'), false);
  assert.equal(acceptsGzip('gzip;q=2'), false);
  assert.equal(acceptsGzip('gzip;q=-1'), false);
  assert.equal(acceptsGzip('*;q=0, gzip'), true, 'an explicit gzip beats the wildcard');
  assert.equal(acceptsGzip('gzip;q=0, *'), false, 'and an explicit refusal beats the wildcard');
  assert.equal(acceptsGzip('identity'), false);
  assert.equal(acceptsGzip(undefined), false);
  assert.equal(acceptsGzip(['gzip']), false);
});

test('4c. an Accept-Encoding header longer than 1024 characters counts as identity', async () => {
  const pad = (n) => 'a,'.repeat(n / 2); // n/2 harmless codings; n is even
  const exact = `${pad(1020)}gzip`;
  assert.equal(exact.length, 1024);
  assert.equal(acceptsGzip(exact), true, '1024 characters is still read');
  assert.equal(acceptsGzip(`${pad(1030)}gzip`), false, 'longer than 1024: identity');
  assert.equal(acceptsGzip(`gzip, ${'a,'.repeat(600)}`), false);
  const res = await get('/js/app.js', { headers: { 'Accept-Encoding': `${pad(1500)}gzip` } });
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-encoding'], undefined);
  assert.equal(res.body.toString('utf8'), jsText);
  assert.equal(res.headers.etag, tagOf(files.js), 'the plain tag');
});

test('4d. .mjs is a JavaScript module and .map is JSON, both with a charset; both revalidate, .mjs compresses', async () => {
  const mod = await get('/js/mod.mjs', { headers: GZIP });
  assert.equal(mod.status, 200);
  assert.equal(mod.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(mod.headers['content-encoding'], 'gzip');
  assert.equal(zlib.gunzipSync(mod.body).toString('utf8'), 'export const mod = "module module module";\n'.repeat(100));
  const map = await get('/js/app.js.map');
  assert.equal(map.status, 200);
  assert.equal(map.headers['content-type'], 'application/json; charset=utf-8');
  assert.match(map.headers.etag, /^W\/"\d+-[\d.]+"$/);
  assert.equal(map.headers['x-content-type-options'], 'nosniff');
  // a data/ file of the same type gets the right type too, and keeps the plain answer
  const dataModule = write(data, 'render/step.mjs', 'export const a = 1;\n');
  const plain = await get('/files/render/step.mjs', { headers: GZIP });
  assert.equal(plain.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers.etag, undefined);
  fs.rmSync(dataModule);
});

test('5. a Range request is answered as it is today: 206 identity, never gzip, no ETag', async () => {
  const res = await get('/js/app.js', { headers: { ...GZIP, Range: 'bytes=0-9' } });
  assert.equal(res.status, 206);
  assert.equal(res.headers['content-encoding'], undefined);
  assert.equal(res.headers.etag, undefined);
  assert.equal(res.headers['content-range'], `bytes 0-9/${Buffer.byteLength(jsText)}`);
  assert.equal(res.headers['content-length'], '10');
  assert.equal(res.body.toString('utf8'), jsText.slice(0, 10));
  assert.equal(res.headers['accept-ranges'], 'bytes');
  // the 416 is identity too
  const bad = await get('/js/app.js', { headers: { ...GZIP, Range: 'bytes=99999999-' } });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers['content-encoding'], undefined);
  // a Range header this server does not understand is still a Range request: whole file, identity, no tag
  const multi = await get('/js/app.js', { headers: { ...GZIP, Range: 'bytes=0-1,5-6', 'If-None-Match': tagOf(files.js, true) } });
  assert.equal(multi.status, 200);
  assert.equal(multi.headers['content-encoding'], undefined);
  assert.equal(multi.headers.etag, undefined);
  assert.equal(multi.body.toString('utf8'), jsText);
});

test('6. a data/ file is never gzipped and gets no ETag: it behaves as before', async () => {
  for (const [p, file] of [['/files/render/final.mp4', files.dataMp4], ['/files/render/notes.js', files.dataJs], ['/files/render/notes.json', files.dataJson]]) {
    const res = await get(p, { headers: { ...GZIP, 'If-None-Match': '*' } });
    assert.equal(res.status, 200, p);
    assert.equal(res.headers['content-encoding'], undefined, p);
    assert.equal(res.headers.etag, undefined, p);
    assert.equal(res.headers.vary, undefined, p);
    assert.equal(res.headers['accept-ranges'], 'bytes', p);
    assert.equal(res.headers['cache-control'], 'no-cache', p);
    assert.equal(res.headers['content-length'], String(fs.statSync(file).size), p);
    securityKept(res);
  }
  const range = await get('/files/render/final.mp4', { headers: { Range: 'bytes=10-19' } });
  assert.equal(range.status, 206);
  assert.equal(range.body.length, 10);
});

test('6b. the real server.js passes { compress: true } for paths.public only', () => {
  const lines = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('serveFile('));
  const compressing = lines.filter((l) => l.includes('compress'));
  assert.equal(compressing.length, 1, 'one call site compresses');
  assert.match(compressing[0], /paths\.public/);
  assert.match(compressing[0], /compress: true/);
  assert.ok(lines.filter((l) => l.includes('paths.data')).every((l) => !l.includes('compress')), 'data/ never does');
});

test('7. the HTML shell (through send()) has no ETag, no gzip and no-store', async () => {
  for (const p of ['/', '/index.html']) {
    const res = await get(p, { headers: { ...GZIP, 'If-None-Match': '*' } });
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.etag, undefined, p);
    assert.equal(res.headers['content-encoding'], undefined, p);
    assert.equal(res.headers['cache-control'], 'no-store', p);
    securityKept(res);
  }
});

test('8. video and other types are never gzipped nor tagged', async () => {
  for (const [p, file] of [['/media/clip.mp4', files.mp4], ['/other.html', files.html]]) {
    const res = await get(p, { headers: { ...GZIP, 'If-None-Match': '*' } });
    assert.equal(res.status, 200, p);
    assert.equal(res.headers['content-encoding'], undefined, p);
    assert.equal(res.headers.etag, undefined, p);
    assert.equal(res.headers.vary, undefined, p);
    assert.equal(res.headers['accept-ranges'], 'bytes', p);
    assert.equal(res.headers['content-length'], String(fs.statSync(file).size), p);
    assert.deepEqual(res.body, fs.readFileSync(file), p);
  }
});

// The Edit screen draws its captions with the video's own font (public/fonts/*.ttf, about 340 KB): it came down again at every opening.
test('8c. a TrueType font holds no compression of its own: it is gzipped once and answers 304 afterwards', async () => {
  const st = fs.statSync(files.ttf);
  const first = await get('/fonts/Inter.ttf', { headers: GZIP });
  assert.equal(first.status, 200);
  assert.equal(first.headers['content-encoding'], 'gzip');
  assert.equal(first.headers.etag, `W/"${st.size}-${st.mtimeMs}-gz"`);
  assert.deepEqual(zlib.gunzipSync(first.body), fs.readFileSync(files.ttf));
  const again = await get('/fonts/Inter.ttf', { headers: { ...GZIP, 'If-None-Match': first.headers.etag } });
  assert.equal(again.status, 304);
  assert.equal(again.body.length, 0);
});

test('8a. already-compressed types (woff2, woff, png, jpg, jpeg, webp, ico) revalidate with a weak ETag and 304, never gzip', async () => {
  const real = fs.readFileSync(new URL('../public/v2/fonts/Inter-400.woff2', import.meta.url)); // a real font of the app
  const made = { 'fonts/real.woff2': real, 'fonts/a.woff': random(3000), 'img/b.jpg': random(3000), 'img/c.jpeg': random(3000), 'img/d.webp': random(3000), 'img/e.ico': random(3000) };
  const list = [['/fonts/Inter-400.woff2', files.woff2], ['/img/icon.png', files.png]];
  for (const [rel, bytes] of Object.entries(made)) {
    write(pub, rel, bytes);
    list.push([`/${rel}`, path.join(pub, rel)]);
  }
  for (const [p, file] of list) {
    const st = fs.statSync(file);
    const first = await get(p, { headers: GZIP });
    assert.equal(first.status, 200, p);
    assert.equal(first.headers.etag, `W/"${st.size}-${st.mtimeMs}"`, p);
    assert.equal(first.headers['content-encoding'], undefined, `${p}: already compressed, never gzipped`);
    assert.equal(first.headers.vary, undefined, `${p}: the answer does not depend on Accept-Encoding`);
    assert.equal(first.headers['accept-ranges'], 'bytes', p);
    assert.equal(first.headers['cache-control'], 'no-cache', p);
    assert.equal(first.headers['content-length'], String(st.size), p);
    assert.deepEqual(first.body, fs.readFileSync(file), p);
    // the second request revalidates: 304, empty, security headers kept
    for (const header of [first.headers.etag, '*']) {
      const again = await get(p, { headers: { ...GZIP, 'If-None-Match': header } });
      assert.equal(again.status, 304, `${p} ${header}`);
      assert.equal(again.body.length, 0, p);
      assert.equal(again.headers.etag, first.headers.etag, p);
      assert.equal(again.headers['cache-control'], 'no-cache', p);
      securityKept(again);
    }
    assert.equal((await get(p, { headers: { 'If-None-Match': `W/"1-1"` } })).status, 200, `${p}: a different tag is a full answer`);
    // HEAD: headers only, and 304 too
    const head = await get(p, { method: 'HEAD' });
    assert.equal(head.body.length, 0, p);
    assert.equal(head.headers.etag, first.headers.etag, p);
    assert.equal(head.headers['content-length'], String(st.size), p);
    assert.equal((await get(p, { method: 'HEAD', headers: { 'If-None-Match': first.headers.etag } })).status, 304, p);
    // a Range request is today's answer: 206, no tag
    const range = await get(p, { headers: { Range: 'bytes=0-9', 'If-None-Match': first.headers.etag } });
    assert.equal(range.status, 206, p);
    assert.equal(range.headers.etag, undefined, p);
    assert.equal(range.body.length, 10, p);
  }
  // video stays untouched even though the same call serves it
  const mp4 = await get('/media/clip.mp4', { headers: { ...GZIP, 'If-None-Match': '*' } });
  assert.equal(mp4.status, 200);
  assert.equal(mp4.headers.etag, undefined);
  // a data/ file of a tagged type keeps today's plain answer
  write(data, 'render/frame.png', png);
  const dataPng = await get('/files/render/frame.png', { headers: { 'If-None-Match': '*' } });
  assert.equal(dataPng.status, 200);
  assert.equal(dataPng.headers.etag, undefined);
  fs.rmSync(path.join(data, 'render/frame.png'));
});

test('8b. a file over 1 MB is not compressed (it keeps its tag)', async () => {
  const res = await get('/js/big.js', { headers: GZIP });
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-encoding'], undefined);
  assert.equal(res.headers['content-length'], '1100000');
  assert.equal(res.headers.etag, tagOf(files.big));
});

test('9. path traversal and a junction escape are still 404, before any cache lookup', async () => {
  for (const p of ['/escape', '/escape-dotdot', '/../outside/secret.txt', '/js/../../outside/secret.txt', '/nothing-here.js', '/js/', '/js']) {
    const res = await get(p, { headers: { ...GZIP, 'If-None-Match': '*' } });
    assert.equal(res.status, 404, p);
    assert.equal(res.headers.etag, undefined, p);
    assert.equal(res.headers['content-encoding'], undefined, p);
    assert.ok(!res.body.toString('utf8').includes('top secret'), p);
  }
});

test('9b. a junction inside public/ cannot reach files outside it', { skip: !junctionMade && 'no junction on this machine' }, async () => {
  const res = await get('/link/secret.txt', { headers: GZIP });
  assert.equal(res.status, 404);
  assert.ok(!res.body.toString('utf8').includes('top secret'));
});

test('10. HEAD answers with headers only', async () => {
  const plain = await get('/js/app.js', { method: 'HEAD' });
  assert.equal(plain.status, 200);
  assert.equal(plain.body.length, 0);
  assert.equal(plain.headers['content-length'], String(Buffer.byteLength(jsText)));
  assert.equal(plain.headers.etag, tagOf(files.js));
  const gz = await get('/js/app.js', { method: 'HEAD', headers: GZIP });
  assert.equal(gz.status, 200);
  assert.equal(gz.body.length, 0);
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.equal(gz.headers['content-length'], (await get('/js/app.js', { headers: GZIP })).headers['content-length'], 'same length a GET sends');
  const cond = await get('/js/app.js', { method: 'HEAD', headers: { ...GZIP, 'If-None-Match': tagOf(files.js, true) } });
  assert.equal(cond.status, 304);
  const media = await get('/media/clip.mp4', { method: 'HEAD', headers: GZIP });
  assert.equal(media.body.length, 0);
  assert.equal(media.headers['content-encoding'], undefined);
});

test('11. a zlib failure falls back to the plain file and is logged', async () => {
  write(pub, 'js/zfail.js', 'const z = 1;\n'.repeat(100));
  const original = zlib.gzipSync;
  zlib.gzipSync = () => { throw new Error('zlib exploded'); };
  warnings.length = 0;
  try {
    const res = await get('/js/zfail.js', { headers: GZIP });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.equal(res.headers['content-length'], String(Buffer.byteLength('const z = 1;\n'.repeat(100))));
    assert.equal(res.headers.etag, weakEtag(fs.statSync(path.join(pub, 'js/zfail.js')), false));
    assert.equal(res.body.toString('utf8'), 'const z = 1;\n'.repeat(100));
  } finally {
    zlib.gzipSync = original;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /gzip/i);
  assert.match(String(warnings[0].extra?.error), /zlib exploded/);
  fs.rmSync(path.join(pub, 'js/zfail.js'));
});

test('12. the gzip cache is bounded, keyed by size and mtime, and compresses once', () => {
  const cache = createGzipCache({ maxFileBytes: 100, maxTotalBytes: 300 });
  let calls = 0;
  const make = (n) => () => { calls += 1; return Buffer.alloc(n, 7); };
  const stat = (size, mtimeMs = 1) => ({ size, mtimeMs });
  assert.equal(cache.fits(stat(100)), true);
  assert.equal(cache.fits(stat(101)), false);
  assert.equal(cache.get('big', stat(101), make(10)), null, 'a file over the limit is not kept');
  assert.equal(calls, 0);

  const a = cache.get('a', stat(50), make(120));
  assert.equal(cache.get('a', stat(50), make(120)), a, 'second ask: same buffer, not compressed again');
  assert.equal(calls, 1);
  cache.get('b', stat(50), make(120));
  assert.deepEqual(cache.stats(), { entries: 2, bytes: 240 });
  cache.get('c', stat(50), make(120));
  assert.deepEqual(cache.stats(), { entries: 2, bytes: 240 }, 'the oldest entry made room');
  const before = calls;
  cache.get('a', stat(50), make(120));
  assert.equal(calls, before + 1, 'a was evicted, so it is compressed again');

  // a changed mtime (same size) or a changed size is a new file: the NEW result comes back and the compressor ran again
  const fresh = createGzipCache({ maxFileBytes: 100, maxTotalBytes: 1000 });
  calls = 0;
  const m1 = fresh.get('m', stat(40, 1), make(21));
  assert.equal(m1.length, 21);
  assert.equal(calls, 1);
  const m2 = fresh.get('m', stat(40, 2), make(22)); // same size, newer mtime
  assert.equal(m2.length, 22, 'the new body, not the kept 21-byte one');
  assert.equal(calls, 2, 'compressed again');
  assert.equal(fresh.get('m', stat(40, 2), make(99)), m2, 'now it is kept again');
  assert.equal(calls, 2);
  const m3 = fresh.get('m', stat(41, 2), make(23)); // new size, same mtime
  assert.equal(m3.length, 23);
  assert.equal(calls, 3);
  assert.deepEqual(fresh.stats(), { entries: 1, bytes: 23 }, 'one entry per file, the byte count follows');

  // a changed size or mtime replaces the entry; the byte count follows
  cache.get('c', stat(50, 2), make(30));
  assert.ok(cache.stats().bytes <= 300);
  const changed = cache.get('d', stat(60), make(10));
  assert.equal(cache.get('d', stat(61), make(11)).length, 11);
  assert.notEqual(cache.get('d', stat(61), make(11)), changed);
  // a result larger than the whole cache is handed back but never kept
  const huge = createGzipCache({ maxFileBytes: 100, maxTotalBytes: 50 });
  assert.equal(huge.get('x', stat(10), make(80)).length, 80);
  assert.deepEqual(huge.stats(), { entries: 0, bytes: 0 });
});

test('13. weakEtag: weak, size-mtime, -gz for the compressed variant', () => {
  assert.equal(weakEtag({ size: 12, mtimeMs: 1700000000000.5 }), 'W/"12-1700000000000.5"');
  assert.equal(weakEtag({ size: 12, mtimeMs: 1700000000000.5 }, true), 'W/"12-1700000000000.5-gz"');
});

test('14. a caller may say how long a file is kept: 200, gzip, 304 and 206 carry it, a 404 and a 416 never do', async () => {
  for (const url of ['/kept/js/app.js', '/kept/img/icon.png', '/kept/media/clip.mp4']) assert.equal((await get(url)).headers['cache-control'], KEPT, url);
  const zipped = await get('/kept/js/app.js', { headers: GZIP });
  assert.equal(zipped.headers['content-encoding'], 'gzip');
  assert.equal(zipped.headers['cache-control'], KEPT);
  const again = await get('/kept/js/app.js', { headers: { ...GZIP, 'If-None-Match': zipped.headers.etag } });
  assert.equal(again.status, 304);
  assert.equal(again.headers['cache-control'], KEPT);
  assert.equal((await get('/kept/media/clip.mp4', { headers: { Range: 'bytes=0-9' } })).headers['cache-control'], KEPT);
  assert.equal((await get('/kept/media/clip.mp4', { headers: { Range: 'bytes=99999999-' } })).headers['cache-control'], 'no-cache');
  assert.equal((await get('/kept/js/none.js')).headers['cache-control'], 'no-store');
  assert.equal((await get('/js/app.js')).headers['cache-control'], 'no-cache', 'without it: as before');
});
