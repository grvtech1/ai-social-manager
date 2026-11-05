// R4-V2 F3 (v6 gate v2-shadow-budget, one look): the hard offset shadow is rationed. --pp-shadow-hard is read by ONE rule (the
// lead card, .next); --pp-shadow-press (and its pressed state) by ONE rule each (the primary button); all of them only in
// looks/reelpop.css; no other box-shadow in v2 CSS is a zero-blur offset. Dependency-free.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cssFiles, parseRules, declarations, readersOf } from './v2-css-util.mjs';

test('--pp-shadow-hard is read by exactly one rule: the lead card (.next), in looks/reelpop.css', () => {
  const r = readersOf('--pp-shadow-hard');
  assert.equal(r.length, 1, `readers: ${JSON.stringify(r.map((x) => x.sel))}`);
  assert.equal(r[0].file, 'looks/reelpop.css');
  assert.equal(r[0].prop, 'box-shadow');
  assert.equal(r[0].selectors.length, 1);
  assert.match(r[0].selectors[0], /\.next$/);
});

test('--pp-shadow-press and --pp-shadow-press-down are each read by exactly one rule: the primary button, in looks/reelpop.css', () => {
  for (const [name, state] of [['--pp-shadow-press', ''], ['--pp-shadow-press-down', ':active']]) {
    const r = readersOf(name);
    assert.equal(r.length, 1, `${name} readers: ${JSON.stringify(r.map((x) => x.sel))}`);
    assert.equal(r[0].file, 'looks/reelpop.css');
    assert.equal(r[0].prop, 'box-shadow');
    assert.deepEqual(r[0].selectors.map((s) => s.replace(':root[data-look="reelpop"] ', '')), [`.btn-primary${state}`, `.btn-neo${state}`]);
  }
});

test('no other box-shadow in v2 CSS is a zero-blur offset (rings and inset lines have no offset)', () => {
  const zero = (v) => /^-?0(?:\.0+)?(?:px|rem)?$/.test(v);
  const hits = [];
  for (const f of cssFiles().filter((x) => x.file !== 'tokens.css')) {
    for (const r of parseRules(f.text).filter((x) => !x.sel.startsWith('@'))) {
      for (const d of declarations(r.body).filter((x) => x.prop === 'box-shadow')) {
        if (/var\(--pp-shadow-(?:hard|press|press-down)\)/.test(d.value)) continue;
        // a literal "<x> <y> 0" is a hard offset when x or y is not 0
        for (const m of d.value.matchAll(/(?<![\w.-])(-?[\d.]+(?:px|rem)?)\s+(-?[\d.]+(?:px|rem)?)\s+0(?:px)?(?![\w.])/g)) {
          if (!zero(m[1]) || !zero(m[2])) hits.push(`${f.file}: ${r.sel} { box-shadow: ${d.value} }`);
        }
      }
    }
  }
  assert.deepEqual(hits, []);
});
