// 5 Dec perf: Today's ~25 small modules were fetched one import layer at a time, and from ~0.3 s they queued behind
// the first API calls on the single-threaded server, so Today's own requests started ~0.5 s after the page opened.
// v2/index.html now names every module Today needs (<link rel="modulepreload">) so the browser fetches them all at
// once, before any API call. This test keeps that list matched to the real imports, so it cannot go stale.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC = path.resolve('public');
const HTML = fs.readFileSync(path.join(PUBLIC, 'v2', 'index.html'), 'utf8');
// Static imports and re-exports only (`import(` with no space is a dynamic import and is not followed).
const STATIC_IMPORT = /(?:^|[;\n])\s*(?:import|export)\s+(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]/g;
// Loaded through import() on every visit (loadToday's AI-pause check; the shell badges): fetched early too.
const ALWAYS_DYNAMIC = ['/v2/features/settings/settings-a.api.js', '/v2/features/inbox/inbox.model.js', '/v2/features/posts/posts.api.js'];

const toUrl = (file) => `/${path.relative(PUBLIC, file).split(path.sep).join('/')}`;
const toFile = (url) => path.join(PUBLIC, ...url.split('/').filter(Boolean));

function staticGraph(entryUrls) {
  const seen = new Set();
  const walk = (url) => {
    if (seen.has(url)) return;
    seen.add(url);
    const file = toFile(url);
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(STATIC_IMPORT)) {
      const spec = m[1];
      if (!spec.startsWith('.') && !spec.startsWith('/')) continue;
      walk(spec.startsWith('/') ? spec : toUrl(path.resolve(path.dirname(file), spec)));
    }
  };
  entryUrls.forEach(walk);
  return seen;
}

const preloaded = [...HTML.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);

test('the import walker reads multi-line imports, re-exports and bare imports, and skips dynamic import()', () => {
  const src = "import {\n  a,\n  b,\n} from './one.js';\nexport * from './two.js';\nimport './three.js';\nconst m = await import('./four.js');";
  assert.deepEqual([...src.matchAll(STATIC_IMPORT)].map((m) => m[1]), ['./one.js', './two.js', './three.js']);
});

test('every module Today needs beyond app.js own imports is preloaded from v2/index.html', () => {
  const shell = staticGraph(['/v2/app.js']);
  const today = staticGraph(['/v2/features/today/today.route.js', ...ALWAYS_DYNAMIC]);
  const needed = [...today].filter((url) => !shell.has(url));
  assert.ok(needed.length > 10, `the walker found Today's modules (${needed.length})`);
  const missing = needed.filter((url) => !preloaded.includes(url));
  assert.deepEqual(missing, [], 'add these to v2/index.html as <link rel="modulepreload">');
});

test('every preloaded module exists, is listed once, and the links come before the app script', () => {
  assert.ok(preloaded.length > 0);
  for (const url of preloaded) assert.ok(fs.existsSync(toFile(url)), `${url} is missing`);
  assert.equal(new Set(preloaded).size, preloaded.length, 'a module is listed twice');
  assert.ok(HTML.lastIndexOf('rel="modulepreload"') < HTML.indexOf('src="/v2/app.js"'));
});
