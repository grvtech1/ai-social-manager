// R4-V2 F3 (decision D2'): the serif italic face is the logo and the accent word on Today and Videos headlines only.
// --pp-font-accent is read only by .brand em and the title / hero-title / band-title em selectors; the family name is spelled only in tokens.css.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cssFiles, parseRules, declarations, readersOf } from './v2-css-util.mjs';

const ALLOWED = /(?:^|\s)(?:\.brand|\.title|\.hero-title|\.band-title) em$/;

test('--pp-font-accent is read only by the logo and the headline accent word', () => {
  const r = readersOf('--pp-font-accent');
  assert.ok(r.length >= 2, 'the logo and the headline accent read it');
  const bad = r.flatMap((x) => x.selectors.filter((s) => !ALLOWED.test(s)));
  assert.deepEqual(bad, []);
});

test('"Instrument Serif" is spelled only in tokens.css and fonts.css', () => {
  const hits = [];
  for (const f of cssFiles().filter((x) => x.file !== 'tokens.css' && x.file !== 'fonts.css')) {
    for (const r of parseRules(f.text).filter((x) => !x.sel.startsWith('@'))) {
      if (declarations(r.body).some((d) => /instrument\s*serif/i.test(d.value))) hits.push(`${f.file}: ${r.sel}`);
    }
  }
  assert.deepEqual(hits, []);
});
