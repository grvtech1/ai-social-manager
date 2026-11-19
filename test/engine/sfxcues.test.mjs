// sfxcues.test.mjs - P1.8: R3 spec -> audio_reel.py cues: an unknown FX name is an error, <= 6 hits per second, existing audio_spec keys win over the Stage
// profile, structure cues (sting at 0.05 s and on the CTA, riser ending on each chapter flip, hush before reveal beats), every stage event gets a hit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fxNames, specEvents, structureCues, toCues, cueEntries, mergeSpec, coverage, BEDS } from '../../src/reels/engine/lib/sfxcues.mjs';
import { runSfxCues, AUDIO_REEL } from '../../src/reels/engine/sfx-cues.mjs';
import { loadFixture, variant } from './helpers.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { DEMO } from './helpers/v13.mjs';

const NAMES = new Set(['whoosh', 'click', 'pop', 'sting', 'riser_short', 'ting']);

test('fxNames reads the FX table of audio_reel.py (LF or CRLF); a file without the table is an error', (t) => {
  const d = makeTmp(t, 'fx-');
  const lf = path.join(d, 'a.py'); fs.writeFileSync(lf, "FX = {\n    'pop': lambda i: 1, 'click': lambda i: 2,\n}\nBEDS = {}\n");
  const crlf = path.join(d, 'b.py'); fs.writeFileSync(crlf, "FX = {\r\n    'pop': lambda i: 1,\r\n}\r\nBEDS = {}\r\n");
  assert.deepEqual([...fxNames(lf)].sort(), ['click', 'pop']); assert.deepEqual([...fxNames(crlf)], ['pop']);
  const none = path.join(d, 'c.py'); fs.writeFileSync(none, 'x = 1\n');
  assert.throws(() => fxNames(none), /FX table not found/);
  if (fs.existsSync(AUDIO_REEL)) { const real = fxNames(AUDIO_REEL); for (const n of ['whoosh', 'click', 'pop', 'sting', 'riser_short']) assert.ok(real.has(n), n); }
});

test('an unknown FX name is an error, never a silent drop', () => {
  assert.throws(() => toCues([{ t: 1, sfx: 'kaboom', lvl: -10 }], { names: NAMES }), /unknown FX name\(s\): kaboom/);
  assert.throws(() => toCues([{ t: 1, sfx: 'pop' }], { names: new Set() }), /FX names/);
});

test('at most 6 hits in any second (beds exempt); hits closer than 0.09 s collapse to the louder one', () => {
  const dense = Array.from({ length: 20 }, (_, i) => ({ t: i * 0.1, sfx: 'click', lvl: -16 }));
  const c = toCues([...dense, { t: 0.5, sfx: 'riser_short', lvl: -16 }], { names: NAMES });
  const hits = c.filter((x) => !BEDS.has(x.sfx));
  for (const h of hits) assert.ok(hits.filter((x) => x.t >= h.t && x.t < h.t + 1).length <= 6);
  assert.ok(c.some((x) => x.sfx === 'riser_short'), 'the bed is kept');
  const near = toCues([{ t: 1, sfx: 'click', lvl: -16 }, { t: 1.05, sfx: 'pop', lvl: -10 }], { names: NAMES });
  assert.deepEqual(near.map((x) => [x.t, x.sfx]), [[1.05, 'pop']]);
});

test('existing audio_spec keys win over the Stage profile; cues are rebuilt; extra_cues kept', () => {
  const m = mergeSpec({ music_db: -18, sections: { c1: 'hook' }, extra_cues: [['t:9.000', 'ting', -12, 0]], cues: [['old']] }, [['t:1.000', 'pop', -16, 0]], [[3, 0.3]]);
  assert.equal(m.music_db, -18); assert.equal(m.duck_db, 9); assert.equal(m.sfx_gain_db, 6); assert.equal(m.sfx_vary, true);
  assert.deepEqual(m.sections, { c1: 'hook' }); assert.deepEqual(m.cues, [['t:1.000', 'pop', -16, 0], ['t:9.000', 'ting', -12, 0]]); assert.deepEqual(m.hushes, [[3, 0.3]]);
});

test('structure: sting at 0.05 s and on the CTA, a riser that ends on every chapter flip, a 0.3 s hush before each reveal beat', () => {
  const S = variant((raw) => { raw.beats[7].cta = true; raw.beats[4].reveal = true; });
  const st = structureCues(S);
  assert.deepEqual(st.cues.filter((c) => c.sfx === 'sting').map((c) => +c.t.toFixed(2)), [0.05, 10.55]);
  assert.deepEqual(st.cues.filter((c) => c.sfx === 'riser_short').map((c) => +(c.t + 0.42).toFixed(2)), [6]);
  assert.deepEqual(st.hushes, [[6, 0.3]]);
});

test('every stage event of the demo gets a hit (beat cuts, events, tracker landings); cue entries are audio_reel rows', () => {
  const S = loadFixture(), ev = specEvents(S);
  assert.ok(ev.some((e) => e.kind === 'beat') && ev.some((e) => e.kind === 'event') && ev.some((e) => e.kind === 'slot'));
  const cues = toCues([...ev, ...structureCues(S).cues], { names: NAMES });
  assert.ok(coverage(ev, cues) >= 0.9, `${coverage(ev, cues)}`);
  assert.match(cueEntries(cues)[0][0], /^t:\d+\.\d{3}$/);
});

test('sfx-cues CLI merges into an existing audio_spec.json (its keys win) and refuses broken JSON', (t) => {
  if (!fs.existsSync(AUDIO_REEL)) { t.skip(`audio_reel.py not here (${AUDIO_REEL})`); return; }
  const d = makeTmp(t, 'sfx-'), f = path.join(d, 'audio_spec.json');
  fs.writeFileSync(f, JSON.stringify({ music_db: -20, sections: { c1: 'hook' } }));
  const r = runSfxCues([DEMO, f], { log: () => {} });
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(j.music_db, -20); assert.equal(j.duck_db, 9); assert.deepEqual(j.sections, { c1: 'hook' }); assert.ok(j.cues.length >= 10);
  assert.ok(r.coverage >= 0.9);
  fs.writeFileSync(f, '{broken');
  assert.throws(() => runSfxCues([DEMO, f], { log: () => {} }), /not valid JSON/);
});
