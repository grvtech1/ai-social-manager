// R4-V2 F3 (v6 gate v2-look-scope, one look): the look is one file whose every selector starts with :root[data-look="reelpop"];
// shared components know no look name; no JS reads the look except core/look.js. Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { V2, cssFiles, parseRules, selectors, stripComments, walk } from './v2-css-util.mjs';

const PREFIX = ':root[data-look="reelpop"]';
const files = cssFiles();
const look = files.find((f) => f.file === 'looks/reelpop.css');

test('looks/reelpop.css exists and every selector in it starts with :root[data-look="reelpop"]', () => {
  assert.ok(look, 'public/v2/css/looks/reelpop.css exists');
  const bad = [];
  let n = 0;
  for (const r of parseRules(look.text)) {
    if (r.sel.startsWith('@')) continue; // @font-face / @keyframes bodies hold no selector
    for (const s of selectors(r.sel)) {
      n++;
      if (!s.startsWith(PREFIX)) bad.push(`${r.at ? `${r.at} | ` : ''}${s}`);
    }
  }
  assert.ok(n > 30, `the look file carries its rules (${n} selectors)`);
  assert.deepEqual(bad, []);
});

test('only tokens.css, looks/ and the v2.css entry (which imports the look file) may name a look: no look word in component, layout, base or utility CSS (comments aside)', () => {
  const hits = files
    .filter((f) => f.file !== 'tokens.css' && f.file !== 'v2.css' && !f.file.startsWith('looks/'))
    .filter((f) => /data-look|reelpop|reel pop|paper desk/i.test(stripComments(f.text)))
    .map((f) => f.file);
  assert.deepEqual(hits, []);
});

test('no "data-look" or look name in v2 JS except core/look.js', () => {
  const js = walk(V2, (n) => n.endsWith('.js'));
  const hits = js
    .filter((f) => f !== 'core/look.js')
    .filter((f) => /data-look|dataset\.look|\breelpop\b/i.test(fs.readFileSync(path.join(V2, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')));
  assert.deepEqual(hits, []);
});

test('the only look value is reelpop: no other data-look value appears in v2 CSS', () => {
  const values = new Set(files.flatMap((f) => [...stripComments(f.text).matchAll(/data-look\s*=\s*["']?([\w-]+)/g)].map((m) => m[1])));
  assert.deepEqual([...values], ['reelpop']);
});
