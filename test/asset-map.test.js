// "The new screens open at once": the v5 shell names its files /b/<hash>/..., so the browser keeps them (src/web/asset-map.js).
// Pure parts only; the real server is in asset-map-server.test.js, the real browser in v5-fast-open-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assetPath, buildAssetMap, fillShell, keptShell, publicState } from '../src/web/asset-map.js';
import { createRouter } from '../public/v5/core/router.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { kept, startOf } from '../public/v5/core/kept.js';

const PUBLIC = path.resolve('public');
const SHELL = fs.readFileSync(path.join(PUBLIC, 'v5', 'index.html'), 'utf8');
// An own copy of the import reader, so that the test does not trust the code it checks.
const STATIC = /(?:^|[;\n])\s*(?:import|export)\s+(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]/g;
const DYNAMIC = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const source = (url) => fs.readFileSync(path.join(PUBLIC, url), 'utf8');
const from = (url, spec) => path.posix.join(path.posix.dirname(url), spec);

test('/b/<any>/path is read for /v5/, /v2/ and /js/', () => {
  assert.deepEqual(assetPath('/b/0a1b2c3d4e5f/v5/app.js'), { hash: '0a1b2c3d4e5f', pathname: '/v5/app.js' });
  assert.deepEqual(assetPath('/b/x/v2/fonts/Inter-400.woff2'), { hash: 'x', pathname: '/v2/fonts/Inter-400.woff2' });
  assert.deepEqual(assetPath('/b/x/js/editor/a.b.js'), { hash: 'x', pathname: '/js/editor/a.b.js' });
});

test('everything else under /b/ is nothing: the API, files, other folders and every other spelling', () => {
  for (const p of [
    '/b/x/api/health', '/b/x/files/media/a.mp4', '/b/x/css/app.css', '/b/x/fonts/a.ttf', '/b/x/index.html', '/b/x/launch', '/b/x/pair',
    '/b/x/v5', '/b/x/v5/', '/b/v5/app.js', '/b//v5/app.js', '/b/x//v5/app.js', '/b/x/v5//app.js', '/b/x/v5/app.js/', '/b/x/V5/app.js',
    '/b/x/v5%2fapp.js', '/b/x/v5%2Fapp.js', '/b/x/v5/%2e%2e/api/health', '/b/x/v5/..%2f..%2fapi', '/b/x/v5/%5c..%5capp.db', '/b/x/v5/app%2ejs',
    '/b/x/v5/..', '/b/x/v5/../api', '/b/x/v5/.hidden', '/b/x/v5/app.js.', '/b/x/v5/index.html::$DATA', '/b/x/v5/INDEX~1.HTM',
    '/b/x/v5/a b.js', '/b/a%2fb/v5/app.js', '/x/b/y/v5/app.js', '/v5/app.js',
  ]) assert.equal(assetPath(p), null, p);
});

test('every file of the app code has a name that the rule takes', () => {
  for (const top of ['v5', 'v2', 'js']) {
    for (const entry of fs.readdirSync(path.join(PUBLIC, top), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const url = path.relative(PUBLIC, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      assert.ok(assetPath(`/b/h/${url}`), url);
    }
  }
});

/** A public folder of its own with one old file: write(name, text) puts a file there with the same old time. */
function smallPublic(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-public-hash-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const file = path.join(dir, 'v5', 'a.js');
  const stamp = new Date('2026-01-01T00:00:00Z');
  const write = (name, text) => { fs.mkdirSync(path.dirname(name), { recursive: true }); fs.writeFileSync(name, text); fs.utimesSync(name, stamp, stamp); };
  write(file, 'one');
  return { dir, file, stamp, write };
}

test('one short hash over name, size and time of every file: any change gives another', (t) => {
  const { dir, file, stamp, write } = smallPublic(t);
  const hashOf = () => publicState(dir).hash;
  const first = hashOf();
  assert.match(first, /^[0-9a-f]{12}$/);
  assert.equal(hashOf(), first, 'the same files, the same hash');
  fs.utimesSync(file, stamp, new Date('2026-01-02T00:00:00Z'));
  const time = hashOf();
  assert.notEqual(time, first, 'only the time');
  write(file, 'three');
  const size = hashOf();
  assert.ok(size !== first && size !== time, 'the size');
  write(path.join(dir, 'b.css'), 'x');
  assert.notEqual(hashOf(), size, 'one more file');
});

test('the hash also stands for what sends the files: a repaired header or file type gives new addresses', (t) => {
  const { dir, write } = smallPublic(t);
  const sender = path.join(os.tmpdir(), `asm-sender-${process.pid}.js`);
  t.after(() => fs.rmSync(sender, { force: true }));
  write(sender, 'js: text/plain');
  const wrong = publicState(dir, sender).hash;
  assert.equal(publicState(dir, sender).hash, wrong);
  write(sender, 'js: text/javascript');
  assert.notEqual(publicState(dir, sender).hash, wrong);
});

test('a file is unchanged only while it has the size and time it had when the hash was made', (t) => {
  const { dir, file, stamp, write } = smallPublic(t);
  const { unchanged } = publicState(dir);
  assert.equal(unchanged(file), true);
  fs.utimesSync(file, stamp, new Date('2026-01-02T00:00:00Z'));
  assert.equal(unchanged(file), false, 'another time');
  write(file, 'one');
  assert.equal(unchanged(file), true, 'put back as it was');
  write(file, '');
  assert.equal(unchanged(file), false, 'empty, as in the middle of an update');
  fs.rmSync(file);
  assert.equal(unchanged(file), false, 'gone');
  const late = path.join(dir, 'v5', 'late.js');
  write(late, 'new');
  assert.equal(unchanged(late), false, 'a file that came later');
});

const map = buildAssetMap(PUBLIC);

test('the first list holds the start modules and Home; every screen of routes.js has its own list', () => {
  assert.match(map.hash, /^[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(map.routes), Object.keys(ROUTES));
  for (const url of ['/v5/ui/top-bar.js', '/v5/core/router.js', '/v5/features/home/home.route.js']) assert.ok(map.first.includes(url), url);
  assert.ok(!map.first.includes('/v5/app.js'), 'the script tag names it already');
  assert.ok(map.routes.edit.includes('/v5/features/edit/edit.route.js'));
  assert.deepEqual(map.routes.home, [], 'Home is in the first list');
});

test('a list leaves no layer to be found one import at a time', () => {
  const start = new Set(['/v5/app.js', ...map.first]);
  for (const [name, list] of [['first', []], ...Object.entries(map.routes)]) {
    const have = new Set([...start, ...list]);
    assert.equal(new Set(list).size, list.length, `${name}: listed twice`);
    for (const url of [...map.first, ...list]) {
      for (const [, spec] of source(url).matchAll(STATIC)) assert.ok(have.has(from(url, spec)), `${name}: ${url} -> ${spec}`);
    }
  }
});

test('no module of the new screens imports by an absolute address (under /b/ it would be loaded a second time)', () => {
  const seen = new Set();
  const walk = (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    for (const [, spec] of [...source(url).matchAll(STATIC), ...source(url).matchAll(DYNAMIC)]) {
      assert.match(spec, /^\./, `${url} imports ${spec}`);
      walk(from(url, spec));
    }
  };
  walk('/v5/app.js');
  assert.ok(seen.size > 500, `the walk found the screens (${seen.size})`);
});

test('the shell is filled: every file under /b/<hash>/, the first modules named before the app script, the other screens listed', () => {
  const out = fillShell(SHELL, map);
  const base = `/b/${map.hash}`;
  assert.doesNotMatch(out, /(href|src)="\/(v5|v2|js)\//, 'no plain address is left');
  assert.ok(out.includes(`<script type="module" src="${base}/v5/app.js"></script>`));
  assert.ok(out.includes(`href="${base}/v2/fonts/Inter-400.woff2"`), 'the font the style sheet will ask for');
  assert.ok(out.includes('__CSRF_TOKEN__'), 'the token place is not touched');
  const preloaded = [...out.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(preloaded, map.first.map((url) => base + url));
  assert.ok(out.lastIndexOf('rel="modulepreload"') < out.indexOf(`${base}/v5/app.js`));
  const block = out.match(/<script type="application\/json" id="route-files">(.*?)<\/script>/s);
  assert.deepEqual(JSON.parse(block[1]), map.routes);
});

test('when the lists cannot be made the shell stays as it was, so the app still starts', (t) => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-public-empty-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const warned = [];
  assert.deepEqual(keptShell(SHELL, empty, { warn: (message) => warned.push(message) }), { html: SHELL, hash: null });
  assert.equal(warned.length, 1);
  const full = keptShell(SHELL, PUBLIC);
  assert.equal(full.hash, map.hash);
  assert.equal(full.html, fillShell(SHELL, map));
});

test('a picture the code names keeps the start the code came with', () => {
  assert.equal(startOf('http://127.0.0.1:1/b/0a1b2c3d4e5f/v5/core/kept.js'), '/b/0a1b2c3d4e5f');
  assert.equal(startOf('http://127.0.0.1:1/v5/core/kept.js'), '');
  assert.equal(startOf('file:///C:/somewhere/public/v5/core/kept.js'), '');
  assert.equal(kept('/v5/look/me.webp'), '/v5/look/me.webp', 'here there is no start');
});

test('before a screen loads, its files are named to the browser all at once, and only the first time', async () => {
  const links = [];
  const doc = {
    getElementById: (id) => (id === 'route-files' ? { textContent: JSON.stringify({ home: [], edit: ['/v5/a.js', '/v2/b.js'] }) } : null),
    createElement: () => ({}),
    head: { append: (link) => links.push(link) },
  };
  let changed;
  const win = { document: doc, location: { hash: '#/edit' }, addEventListener: (type, fn) => { changed = fn; }, removeEventListener: () => {} };
  const seen = [];
  const route = (name) => async () => { seen.push(`${name}:${links.length}`); return { mount: () => {} }; };
  const view = { innerHTML: '', setAttribute: () => {}, removeAttribute: () => {}, querySelector: () => null };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const go = async (hash) => { win.location.hash = hash; changed(); await settle(); };
  const stop = createRouter({ routes: { home: route('home'), edit: route('edit') }, view, win, onError: (err) => assert.fail(err) });
  await settle(); // the router opens the address it starts on by itself
  await go('#/home');
  await go('#/edit');
  assert.deepEqual(links, [{ rel: 'modulepreload', href: '/v5/a.js' }, { rel: 'modulepreload', href: '/v2/b.js' }]);
  assert.deepEqual(seen, ['edit:2', 'home:2', 'edit:2'], 'named before the screen is asked for');
  stop();
});
