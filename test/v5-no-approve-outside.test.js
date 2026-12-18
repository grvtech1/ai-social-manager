// W3.2 S4: in the new app, only the approve folder may call the approve endpoint. The Review screen itself sends nothing:
// no identifier "approve" or "acknowledged" and no call other than GET in its folder (its slot list may import the approve folder).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const V5 = path.resolve(import.meta.dirname, '../public/v5');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = path.join(dir, e.name);
  return e.isDirectory() ? files(full) : e.name.endsWith('.js') ? [full] : [];
});
const rel = (f) => path.relative(V5, f).split(path.sep).join('/');
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
const IMPORTS = /\b(?:import\s*(?:\(\s*)?|from\s*)['"][^'"]+['"]/g;
const noImports = (src) => src.replace(IMPORTS, '');
const noStrings = (src) => src.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, "''");

test('only features/approve/ names the approve endpoint or calls an approve function', () => {
  const calls = /\/api\/[^'"`\s]*approve|\.approve\s*\(|postApprove/;
  const hits = files(V5).filter((f) => !rel(f).startsWith('features/approve/')).filter((f) => calls.test(noImports(noComments(fs.readFileSync(f, 'utf8')))));
  assert.deepEqual(hits.map(rel), []);
});

test('the Review folder (but its slot list) has no approve identifier and no method other than GET', () => {
  const dir = path.join(V5, 'features/review');
  const own = files(dir).filter((f) => path.basename(f) !== 'review.slots.js');
  assert.ok(own.length >= 4, 'the review files are there');
  for (const f of own) {
    const src = noImports(noComments(fs.readFileSync(f, 'utf8')));
    assert.doesNotMatch(noStrings(src), /\b(?:approve|acknowledged)\b/, rel(f));
    assert.doesNotMatch(src, /\/approve['"`/?]/, rel(f));
    assert.doesNotMatch(src, /['"`](?:POST|PUT|PATCH|DELETE)['"`]/i, rel(f));
  }
});

test('the scan finds what it must', () => {
  assert.match(noImports("api('POST', `/api/content/${id}/approve`)"), /\/api\/[^'"`\s]*approve/);
  assert.equal(/\/api\/[^'"`\s]*approve/.test(noImports("import { x } from '../approve/approve.view.js';")), false);
  assert.match(noStrings('const approve = 1;'), /\bapprove\b/);
  assert.doesNotMatch(noStrings("const t = 'Approved, version 3';"), /\bapprove\b/);
});
