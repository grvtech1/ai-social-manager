// spec validation: the good fixture lints clean; deliberately bad specs are rejected with a clear code + message.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { loadFixture, variant } from './helpers.mjs';

const codes = (res) => res.errors.map((e) => e.code);
const has = (res, code, re) => res.errors.some((e) => e.code === code && (!re || re.test(e.msg)));

test('the demo fixture lints clean', () => {
  const res = lintSpec(loadFixture());
  assert.deepEqual(res.errors, []);
  assert.ok(res.stats.changesPerMin >= 40);
});

test('bad beat order is rejected (ORDER)', () => {
  const res = lintSpec(variant((r) => { [r.beats[2], r.beats[3]] = [r.beats[3], r.beats[2]]; }));
  assert.ok(has(res, 'ORDER', /before the previous beat/), JSON.stringify(res.errors));
});

test('overlapping beats are rejected (OVERLAP)', () => {
  const res = lintSpec(variant((r) => { r.beats[1].a = 1.2; }));
  assert.ok(has(res, 'OVERLAP', /overlaps/), JSON.stringify(res.errors));
});

test('a gap between beats is rejected (GAP)', () => {
  const res = lintSpec(variant((r) => { r.beats[2].b = 4.0; }));
  assert.ok(has(res, 'GAP'), JSON.stringify(res.errors));
});

test('an unknown scene is rejected with the known ones listed (SCENE)', () => {
  const res = lintSpec(variant((r) => { r.beats[0].scene = 'nope'; }));
  assert.ok(has(res, 'SCENE', /unknown scene "nope".*card, num/), JSON.stringify(res.errors));
});

test('unknown pose and unknown mouth mode are rejected (POSE, MOUTH)', () => {
  const res = lintSpec(variant((r) => { r.beats[0].pose = 'moonwalk'; r.beats[1].mouth = 'screaming'; }));
  assert.ok(has(res, 'POSE', /moonwalk/) && has(res, 'MOUTH', /screaming/), JSON.stringify(res.errors));
});

test('a beat longer than 3.2 s without a sub-event is rejected (GAPSPAN)', () => {
  const res = lintSpec(variant((r) => { r.beats[3].b = 9; r.beats[3].events = []; r.beats.splice(4, 2); }));
  assert.ok(has(res, 'GAPSPAN', /without a change/), JSON.stringify(res.errors));
});

test('fewer than 40 changes/min is rejected (CHANGES)', () => {
  const res = lintSpec(variant((r) => { r.beats.forEach((b) => { b.events = []; }); r.beats = r.beats.slice(0, 4).map((b, i) => ({ ...b, a: i * 3, b: i * 3 + 3 })); }));
  assert.ok(has(res, 'CHANGES', /visible changes/), JSON.stringify(res.errors));
});

test('a light/dark mix outside 55-75 % light is rejected (LIGHT, >= 20 s)', () => {
  const res = lintSpec(variant((r) => { r.duration = 24; r.beats.forEach((b) => { b.theme = 'paper'; }); r.beats.push({ ...r.beats[7], id: 'x', a: 12, b: 24, events: [14, 17, 20, 22] }); r.beats[7].b = 12; }), { scanScenes: false });
  assert.ok(has(res, 'LIGHT', /light beats are/), JSON.stringify(res.errors));
});

test('headline words that do not match timeline caps are rejected (HEADLINE)', () => {
  const wrongWord = lintSpec(variant((r) => { r.beats[0].headline.words[1].w = 'betaa'; }));
  const wrongTime = lintSpec(variant((r) => { r.beats[0].headline.words[1].t = 1.0; }));
  const gapWords = lintSpec(variant((r) => { r.beats[0].headline.words = [r.beats[0].headline.words[0], r.beats[0].headline.words[2]]; }));
  assert.ok(has(wrongWord, 'HEADLINE', /not in timeline caps/), JSON.stringify(wrongWord.errors));
  assert.ok(has(wrongTime, 'HEADLINE', /not in timeline caps/), JSON.stringify(wrongTime.errors));
  assert.ok(has(gapWords, 'HEADLINE', /not consecutive/), JSON.stringify(gapWords.errors));
});

test('a number on screen that is not in the sources file is rejected (NUMBER)', () => {
  const res = lintSpec(variant((r) => { r.beats[0].chips = [{ v: '99 pts', s: 'demo, 2026' }]; }));
  assert.ok(has(res, 'NUMBER', /99 .*not in the sources/), JSON.stringify(res.errors));
  const ok = lintSpec(variant((r) => { r.beats[0].chips = [{ v: '7 pts', s: 'demo, 2026' }]; }));
  assert.ok(!codes(ok).includes('NUMBER'), JSON.stringify(ok.errors));
});

test('a chapter strip that is off the chapter times is rejected (CHAPTER)', () => {
  const res = lintSpec(variant((r) => { r.chapters[1].a = 6.5; r.chapters[0].b = 6.5; }));
  assert.ok(has(res, 'CHAPTER', /flip off the chapter time/), JSON.stringify(res.errors));
});

test('the built-in placeholder scene is refused (PLACEHOLDER)', () => {
  const res = lintSpec(variant((r) => { r.beats[0].scene = '_placeholder'; }));
  assert.ok(has(res, 'PLACEHOLDER'), JSON.stringify(res.errors));
});
