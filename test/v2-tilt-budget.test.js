// R4-V2 F3 (v6 gate v2-tilt-budget): a tilt exists only as a sticker/marker on Today (--pp-tag-rotate-loud, read under
// [data-screen="today"]) and the lead poster (--pp-poster-rotate); every other rotate() in v2 CSS is one of those two
// tokens; both go flat with reduced motion, and both also with compact density. Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CSS_DIR, cssFiles, parseRules, declarations, readersOf, customProps } from './v2-css-util.mjs';

test('--pp-tag-rotate-loud is read by one rule, and only under [data-screen="today"]', () => {
  const r = readersOf('--pp-tag-rotate-loud');
  assert.equal(r.length, 1, JSON.stringify(r.map((x) => x.sel)));
  assert.equal(r[0].prop, '--pp-tag-rotate');
  assert.ok(r[0].selectors.every((s) => s.includes('[data-screen="today"]')), r[0].sel);
});

test('--pp-poster-rotate is read by the lead poster only', () => {
  const r = readersOf('--pp-poster-rotate');
  assert.equal(r.length, 1, JSON.stringify(r.map((x) => x.sel)));
  assert.ok(r[0].selectors.every((s) => /\.hero-poster$/.test(s)), r[0].sel);
});

test('every rotate() in v2 CSS goes through --pp-tag-rotate or --pp-poster-rotate', () => {
  const hits = [];
  for (const f of cssFiles().filter((x) => x.file !== 'tokens.css')) {
    for (const r of parseRules(f.text).filter((x) => !x.sel.startsWith('@'))) {
      for (const d of declarations(r.body)) {
        if (/\brotate(?:[XYZ]|3d)?\(/.test(d.value) && !/^rotate\(var\(--pp-(?:tag|poster)-rotate\)\)$/.test(d.value) && d.value !== 'rotate(var(--pp-chev-rotate-open))') hits.push(`${f.file}: ${r.sel} { ${d.prop}: ${d.value} }`);
        if (d.prop === 'rotate') hits.push(`${f.file}: ${r.sel} { rotate: ${d.value} }`);
      }
    }
  }
  assert.deepEqual(hits, []);
});

test('reduced motion and compact density flatten the tilts (tokens.css)', () => {
  const rules = parseRules(fs.readFileSync(path.join(CSS_DIR, 'tokens.css'), 'utf8'));
  const props = (sel, at) => Object.assign({}, ...rules.filter((r) => r.sel === sel && r.at === at).map((r) => customProps(r.body)));
  const media = props(':root[data-look="reelpop"]', '@media (prefers-reduced-motion: reduce)');
  const attr = props(':root[data-look="reelpop"][data-motion="reduce"]', '');
  const compact = props(':root[data-look="reelpop"][data-density="compact"]', '');
  for (const [name, set] of [['prefers-reduced-motion', media], ['data-motion=reduce', attr], ['data-density=compact', compact]]) {
    assert.equal(set['--pp-tag-rotate-loud'], '0deg', `${name} flattens the sticker tilt`);
    assert.equal(set['--pp-poster-rotate'], '0deg', `${name} flattens the poster tilt`);
  }
});
