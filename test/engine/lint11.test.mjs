// lint v1.1: every rule has a bad fixture (fires, with the beat named) and a good one (silent); warnings by default, errors in strict mode; waivers work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lintV11 } from '../../src/reels/engine/lib/lint-v11.mjs';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { coverage, reversals } from '../../src/reels/engine/lib/probe.mjs';
import { loadFixture, variant } from './helpers.mjs';

const codes = (r) => r.warnings.map((w) => w.code);
const timeline = (caps) => ({ fps: 30, dur: 12, segs: {}, ev: {}, caps: [{ a: 0, b: 12, words: caps.map(([w, t]) => ({ w, t })) }] });
function spec(fn, caps) {
  const S = variant(fn); S.timeline = timeline(caps || [['alpha', 0.2], ['beta', 0.7]]); return S;
}
const SAY = [['maang', 4.6], ['lagbhag', 5.0], ['375', 5.4], ['megawatt', 5.9]];

test('the demo fixture (a hard-cut demo: 4 paper/dark flips in 6 s) has only theme-flip findings', () => {
  const r = lintV11(loadFixture());
  assert.deepEqual(r.errors, []); assert.deepEqual([...new Set(codes(r))].sort(), ['FLIPDENSITY', 'THEMEFLIP']);
});

test('PAYOFF: numbers and units are said but the headline has none -> warns; a headline carrying one is silent; spokenOnly / lintOk waive', () => {
  const bad = lintV11(spec(() => {}, SAY));
  assert.ok(codes(bad).includes('PAYOFF'), JSON.stringify(bad));
  assert.equal(bad.warnings.find((w) => w.code === 'PAYOFF').beat, 'b4');
  const good = lintV11(spec((r) => { r.beats[3].headline.words = [{ w: '375', t: 5.4 }, { w: 'megawatt', t: 5.9, key: true }]; }, SAY));
  assert.ok(!codes(good).includes('PAYOFF'));
  assert.ok(!codes(lintV11(spec((r) => { r.beats[3].spokenOnly = ['375', 'megawatt']; }, SAY))).includes('PAYOFF'));
  assert.ok(!codes(lintV11(spec((r) => { r.beats[3].lintOk = ['PAYOFF']; }, SAY))).includes('PAYOFF'));
});

test('strict turns the same finding into an error (spec.lint.strict or the option)', () => {
  assert.ok(lintV11(spec(() => {}, SAY), { strict: true }).errors.some((e) => e.code === 'PAYOFF'));
  assert.ok(lintV11(spec((r) => { r.lint = { strict: true }; }, SAY)).errors.some((e) => e.code === 'PAYOFF'));
  const full = lintSpec(spec((r) => { r.lint = { strict: true }; }, SAY));
  assert.ok(full.errors.some((e) => e.code === 'PAYOFF'), 'lintSpec carries the v1.1 findings');
});

test('STALEHEAD: a long beat whose voice runs on long after the headline words', () => {
  const caps = [['delta', 1.7], ['epsilon', 2.2], ['zeta', 2.6], ['aur', 4.5]];
  const S = spec((r) => { r.beats[1].b = 4.6; r.beats[2].a = 4.6; r.beats[2].events = [5.0]; r.beats[1].events = [2.2]; }, caps);
  assert.ok(codes(lintV11(S)).includes('STALEHEAD'), JSON.stringify(lintV11(S)));
  assert.ok(!codes(lintV11(spec(() => {}, [['delta', 1.7], ['epsilon', 2.2], ['zeta', 2.6]]))).includes('STALEHEAD'));
});

test('NAMEDSRC: a named source spoken in a beat must be in its headline', () => {
  const caps = [['IT', 1.6], ['Ministry', 1.9], ['ke', 2.2]];
  const bad = lintV11(spec((r) => { r.namedSources = ['IT Ministry']; }, caps));
  assert.ok(codes(bad).includes('NAMEDSRC'), JSON.stringify(bad));
  const good = lintV11(spec((r) => { r.namedSources = ['IT Ministry']; r.beats[1].headline.words = [{ w: 'IT', t: 1.6 }, { w: 'Ministry', t: 1.9, key: true }]; }, caps));
  assert.ok(!codes(good).includes('NAMEDSRC'));
});

test('CHIPSPOIL: a chip with a number shown from the beat start, long before it is said, warns; chip.at on the word is silent', () => {
  const bad = lintV11(spec((r) => { r.beats[3].chips = [{ v: '375 MW', s: 'src' }]; }, SAY));
  assert.ok(codes(bad).includes('CHIPSPOIL'), JSON.stringify(bad));
  assert.match(bad.warnings.find((w) => w.code === 'CHIPSPOIL').msg, /chip\.at = 5\.40/);
  assert.ok(!codes(lintV11(spec((r) => { r.beats[3].chips = [{ v: '375 MW', s: 'src', at: 5.4 }]; }, SAY))).includes('CHIPSPOIL'));
});

test('THEMEFLIP: paper <-> dark on a hard cut warns; a crossfade or hard:true is silent; FLIPDENSITY for 4 flips in 12 s', () => {
  const S = variant((r) => { r.beats[2].in = { type: 'cut', dur: 0 }; });
  assert.ok(codes(lintV11(S)).includes('THEMEFLIP'));
  assert.ok(!codes(lintV11(variant((r) => { r.beats[2].in = { type: 'crossfade', dur: 0.2 }; r.beats[3].in = { type: 'crossfade', dur: 0.2 }; r.beats[5].in = { type: 'crossfade', dur: 0.2 }; r.beats[6].in = { type: 'crossfade', dur: 0.2 }; }))).includes('THEMEFLIP'));
  assert.ok(!codes(lintV11(variant((r) => { r.beats[2].hard = true; r.beats[3].hard = true; r.beats[5].hard = true; r.beats[6].hard = true; }))).includes('THEMEFLIP'));
  assert.ok(codes(lintV11(variant((r) => { [2, 3, 5, 6].forEach((i) => { r.beats[i].hard = true; }); }))).includes('FLIPDENSITY'), 'the demo flips paper/dark 4 times in 6 s');
});

test('POSECOUNT: count_N pose vs the numbers the beat says or shows, or beat.count', () => {
  const caps = [['panch', 3.1], ['5', 3.4], ['boond', 3.7]];
  const bad = lintV11(spec((r) => { r.beats[3].pose = 'count_3'; r.beats[2].pose = 'rest'; }, [['paanch', 4.6], ['5', 4.9], ['boond', 5.2]]));
  assert.ok(codes(bad).includes('POSECOUNT'), JSON.stringify(bad));
  assert.ok(!codes(lintV11(spec((r) => { r.beats[3].pose = 'count_3'; r.beats[3].count = 3; }, [['paanch', 4.6]]))).includes('POSECOUNT'));
  assert.ok(codes(lintV11(spec((r) => { r.beats[3].pose = 'count_3'; r.beats[3].count = 5; }, caps))).includes('POSECOUNT'));
});

test('RAMP: a long counter ramp has readable unsourced intermediates; a short one or ramp:"ok" is fine', () => {
  const long = variant((r) => { r.counter = [{ t: 0, text: 'A 1' }, { t: 2, t1: 3.5, from: 1, to: 9, dp: 0, text: 'A {n}' }]; });
  assert.ok(codes(lintV11(long)).includes('RAMP'));
  assert.ok(!codes(lintV11(variant((r) => { r.counter = [{ t: 2, t1: 2.4, from: 1, to: 9, dp: 0, text: 'A {n}' }]; }))).includes('RAMP'));
  assert.ok(!codes(lintV11(variant((r) => { r.counter = [{ t: 2, t1: 3.5, from: 1, to: 9, dp: 0, text: 'A {n}', ramp: 'ok' }]; }))).includes('RAMP'));
});

test('probe maths: coverage of the hero band and direction reversals per second', () => {
  assert.equal(coverage([]), 0);
  assert.ok(coverage([{ name: 'card', vis: true, x: 0, y: 330, w: 1080, h: 870 }]) > 0.97);
  assert.equal(coverage([{ name: 'card', vis: false, x: 0, y: 330, w: 1080, h: 870 }, { name: 'fact-0', vis: true, x: 0, y: 330, w: 1080, h: 870 }]), 0);
  const half = coverage([{ name: 'c', vis: true, x: 0, y: 330, w: 540, h: 870 }]); assert.ok(half > 0.45 && half < 0.55);
  const flip = Array.from({ length: 20 }, (_, i) => (i % 2 ? 100 : 40));              // flips every 0.1 s = 10 Hz reversals
  assert.ok(reversals(flip, 0.1) > 1.7);
  assert.equal(reversals(Array.from({ length: 20 }, (_, i) => i * 10), 0.1), 0);        // steady motion
  assert.equal(reversals(Array.from({ length: 20 }, (_, i) => (i % 2 ? 2 : 0)), 0.1), 0, 'sub-noise jitter is ignored');
});

test('relativeTracks removes the stage-wide movement (camera punch) so only a prop\'s own flipping is counted', async () => {
  const { relativeTracks, reversals } = await import('../../src/reels/engine/lib/probe.mjs');
  const punch = Array.from({ length: 20 }, (_, i) => (i % 2 ? 60 : 0));                  // every prop jolts together at 5 Hz
  const mk = (extra) => new Map(['a', 'b', 'c', 'd', 'e', 'f'].map((k, j) => [k, { x: punch.map((v) => v + j * 10 + (k === extra ? 0 : 0)), y: punch.map(() => 500) }]));
  const all = mk(); assert.ok(reversals(all.get('a').x, 0.1) > 1.7, 'the raw series flips');
  const rel = relativeTracks(all); assert.equal(reversals(rel.get('a').x, 0.1), 0, 'a shared punch is not the prop\'s own flipping');
  const own = mk(); own.set('b', { x: punch.map((v, i) => (i % 2 ? 300 : 40) + v), y: punch.map(() => 500) });
  assert.ok(reversals(relativeTracks(own).get('b').x, 0.1) > 1.7, 'a prop that flips on its own still counts');
  assert.equal(relativeTracks(new Map([['a', { x: punch, y: punch }]])).get('a').x, punch, 'under 5 props nothing is subtracted');
});
