// GET /fx/<folder>/<file>.js: the engine's page parts, and nothing else, so the Edit screen draws with the render's code.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRouter } from '../src/web/http.js';
import { registerFootageFx } from '../src/web/api-footage-fx.js';
import { ENGINE_VERSION } from '../src/footage-fx/version.js';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../../src/footage-fx');
const FOLDERS = ['core', 'blocks', 'recipes', 'runtime'];
const router = createRouter();
registerFootageFx(router);

function get(url, headers = {}) {
  const route = router.match('GET', url);
  if (!route) return { status: 404, headers: {}, body: '' };
  const got = { status: 0, headers: {}, body: '' };
  const res = {
    writeHead(status, h) { got.status = status; got.headers = h; },
    end(body) { got.body = body ? String(body) : ''; },
  };
  route.handler({ headers }, res, route.params);
  return got;
}

test('every .js file of core, blocks, recipes and runtime is served as it is, with the engine version as its tag', () => {
  for (const dir of FOLDERS) {
    for (const file of fs.readdirSync(path.join(ROOT, dir))) {
      const got = get(`/fx/${dir}/${file}`);
      assert.equal(got.status, 200, `${dir}/${file}`);
      assert.equal(got.body, fs.readFileSync(path.join(ROOT, dir, file), 'utf8'));
      assert.match(got.headers['Content-Type'], /^text\/javascript/);
      assert.equal(got.headers.ETag, `"fx-${ENGINE_VERSION}"`);
      assert.equal(got.headers['Cache-Control'], 'no-cache');
      assert.ok(got.headers['Content-Security-Policy'], 'the app policy is on it');
    }
  }
});

test('a browser that holds this engine version is told so, without the file', () => {
  const got = get('/fx/core/plan.js', { 'if-none-match': `"fx-${ENGINE_VERSION}"` });
  assert.deepEqual([got.status, got.body], [304, '']);
  assert.equal(get('/fx/core/plan.js', { 'if-none-match': '"fx-old"' }).status, 200);
});

test('nothing else: not the Node files, not another folder, not a path that climbs out', () => {
  for (const url of ['/fx/index.js', '/fx/core/index.js', '/fx/core/nothing.js', '/fx/core/..%2Findex.js', '/fx/..%2F/server.js',
    '/fx/core/..%5Cindex.js', '/fx/media/footage-effects.js', '/fx/core/plan.js%00', '/fx/core/constructor']) {
    assert.equal(get(url).status, 404, url);
  }
});

test('every import of a served file is a served file', () => {
  for (const dir of FOLDERS) {
    for (const file of fs.readdirSync(path.join(ROOT, dir))) {
      for (const [, spec] of get(`/fx/${dir}/${file}`).body.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)) {
        const url = new URL(spec, `http://x/fx/${dir}/${file}`).pathname;
        assert.equal(get(url).status, 200, `${dir}/${file} imports ${spec}`);
      }
    }
  }
});

test('the app\'s own number reading is served too, for "Suggest places", and nothing else of that folder', () => {
  const got = get('/fx/edit/spoken-numbers.js');
  assert.equal(got.status, 200);
  assert.equal(got.body, fs.readFileSync(path.join(ROOT, '../edit/spoken-numbers.js'), 'utf8'));
  assert.doesNotMatch(got.body, /^import /m, 'it stands alone in the page');
  assert.equal(get('/fx/edit/tokens.js').status, 404);
});

test('the app registers the route', () => {
  assert.match(fs.readFileSync(path.join(ROOT, '../server.js'), 'utf8'), /registerFootageFx\(router\)/);
  assert.match(fs.readFileSync(path.join(ROOT, '../server.js'), 'utf8'), /registerEditorEffects\(router, ctx\)/);
});
