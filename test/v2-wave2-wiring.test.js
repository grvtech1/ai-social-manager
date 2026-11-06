// R4-V2 wave 2 (integrator): checks that only matter once seven separately built pages sit in one tree. Dependency-free: reads source as text.
//  - every route file under features/ has a row in core/routes.js (and the other way round), so a finished page cannot be left unreachable
//  - every relative import in public/v2 (static, and import('literal')) points at a file that exists: a merge or a rename leaves no dead import
//  - strings/en.js has each page's block once (the builders' blocks were merged by union): a repeated block would silently replace the first
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROUTES, resolveHash } from '../public/v2/core/routes.js';
import { BRIDGE_ROWS } from '../public/v2/features/bridges/bridges.rows.js';
import { STRINGS } from '../public/v2/strings/en.js';

const V2 = path.join(import.meta.dirname, '..', 'public', 'v2');
const walk = (dir, ext) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []));
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const rel = (file) => path.relative(V2, file).replaceAll('\\', '/');

test('every features/<area>/<area>.route.js has a v2 row in core/routes.js, and every v2 row has its file', () => {
  const routeFiles = walk(path.join(V2, 'features'), '.route.js').map(rel).sort();
  const rowFiles = [...ROUTES.filter((r) => r.kind === 'v2' && !r.key.endsWith('-tools')).map((r) => `features/${r.key}/${r.key}.route.js`), 'features/bridges/bridges.route.js'].sort(); // the four '-tools' rows all load the one bridges page
  assert.deepEqual(routeFiles, rowFiles);
});

test('every relative import in public/v2 points at a file that exists (static, re-export and import("literal"))', () => {
  const bad = [];
  let checked = 0;
  for (const file of walk(V2, '.js')) {
    const src = stripComments(fs.readFileSync(file, 'utf8'));
    const specs = [
      ...src.matchAll(/\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]/g),
      ...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((m) => m[1]).filter((s) => s.startsWith('.') || s.startsWith('/'));
    for (const spec of specs) {
      checked += 1;
      const target = spec.startsWith('/') ? path.join(V2, '..', spec) : path.resolve(path.dirname(file), spec);
      if (!fs.existsSync(target)) bad.push(`${rel(file)} -> ${spec}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(checked > 300, `checked ${checked} imports`);
});

test('strings/en.js: the merged page blocks are there once each, and no top-level block is repeated', () => {
  const src = fs.readFileSync(path.join(V2, 'strings', 'en.js'), 'utf8');
  const tops = [...src.matchAll(/^  ([A-Za-z0-9_]+)(?:: [{[]|,$)/gm)].map((m) => m[1]); // a block written in place, or one imported from en.settings.js
  assert.equal(new Set(tops).size, tops.length, `a block appears twice: ${tops.filter((k, i) => tops.indexOf(k) !== i).join(', ')}`);
  for (const block of ['today', 'videos', 'posts', 'inbox', 'ideas', 'stats', 'settingsB']) {
    assert.ok(tops.includes(block), `${block} block`);
    assert.equal(typeof STRINGS[block], 'object', `${block} is an object at run time`);
  }
  assert.deepEqual(Object.keys(STRINGS).sort(), [...new Set(tops)].sort(), 'the blocks the file declares are the keys that exist');
});

// A page nobody links to is lost work: the More tools pages and the recording page were built behind rows, and the only way a person
// reaches them is a link or a button in another page. Each row below has a sample address that must (1) resolve to that row, and (2) be
// written as a link target in some other file of public/v2 (not the route table, the row list, the bridges themselves or the strings).
const LINKED = Object.freeze({
  'inbox-tools': ['#/inbox/tools'],
  'ideas-tools': ['#/ideas/tools'],
  'posts-tools': ['#/posts/tools', '#/posts/p_1/tools'],
  'videos-tools': ['#/videos/v_1/tools'],
  record: ['#/record/c_1'],
});
const ROW_FILES = new Set(['core/routes.js', 'features/bridges/bridges.rows.js']);
// the sample with its id replaced by "anything that is one path part": a template slot ${...} or plain text
const ID_PART = String.raw`(?:\$\{[^}]*\}|[^/'"\x60\s]+)`;
const asPattern = (sample) => sample.replace(/\/(p_1|c_1|v_1)(?=\/|$)/, `/${ID_PART}`); // the samples hold no other character a pattern treats as special

test('every bridge row and the record row has a sample address here, so a new row cannot go unchecked', () => {
  assert.deepEqual(Object.keys(LINKED).sort(), [...BRIDGE_ROWS.map((r) => r.key), 'record'].sort());
});

test('each sample address resolves to the row it stands for', () => {
  for (const [key, samples] of Object.entries(LINKED)) {
    for (const hash of samples) {
      const r = resolveHash(hash);
      assert.equal(r.type, 'route', hash);
      assert.equal(r.key, key, hash);
    }
  }
});

test('every bridge row and the record row is linked from somewhere in public/v2 (a link or button in a page that is not the row list)', () => {
  const sources = walk(V2, '.js')
    .filter((f) => !ROW_FILES.has(rel(f)) && !rel(f).startsWith('features/bridges/') && !rel(f).startsWith('strings/'))
    .map((f) => ({ name: rel(f), text: stripComments(fs.readFileSync(f, 'utf8')) }));
  const missing = [];
  for (const [key, samples] of Object.entries(LINKED)) {
    for (const hash of samples) {
      const re = new RegExp(asPattern(hash));
      if (!sources.some((s) => re.test(s.text))) missing.push(`${key}: nothing links to ${hash}`);
    }
  }
  assert.deepEqual(missing, []);
});

// The project's file-size guide is 800 lines. strings/en.js grew past it (about 1000 lines) as the pages were merged; the two Settings blocks now
// live in strings/en.settings.js and en.js imports them, so STRINGS is still the one import for all code.
const MAX_LINES = 800;
test(`no JavaScript file in public/v2 is longer than ${MAX_LINES} lines`, () => {
  const long = walk(V2, '.js').map((f) => [rel(f), fs.readFileSync(f, 'utf8').split('\n').length]).filter(([, n]) => n > MAX_LINES);
  assert.deepEqual(long, []);
});
