// 30 Oct 2026: the dashboard's CSP is style-src 'self', so a style="" attribute in markup is blocked in the real app
// (the canvas overlay and the range-preview <video> shipped with them and only the screens smoke caught it).
// Every style lives in public/css; dynamic positions go through the style object (el.style.left = …).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('public/js');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
});
// Comments say "style=" when they explain this rule; data-*-style attributes are not styles.
const withoutComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

test('no style="" attribute in front-end markup (the CSP would block it)', () => {
  const hits = [];
  for (const file of files(root)) {
    const src = withoutComments(fs.readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/(?<![\w-])style=["'`$]/g)) hits.push(`${path.relative(root, file)}: …${src.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ')}…`);
  }
  assert.deepEqual(hits, []);
});

test('no setAttribute("style", …) in front-end code', () => {
  const hits = files(root).filter((file) => /setAttribute\(\s*['"]style['"]/.test(withoutComments(fs.readFileSync(file, 'utf8'))));
  assert.deepEqual(hits.map((f) => path.relative(root, f)), []);
});
