// P1D D1: how long a shot takes, from his own earlier runs only. Never a default number. Pure.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/looks-estimate.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_KEYS } from '../src/looks/catalog.js';
import { HISTORY_KEEP } from '../src/looks/limits.js';
import { estimateLook, INSTANT_LOOKS, PER_LINE_LOOKS } from '../src/looks/estimate.js';
import { deepFreeze } from './looks-rules-helpers.js';

const MIN = 60_000;
// A run that took `minutes` minutes for a shot of `seconds` seconds.
const run = (look, seconds, minutes, over = {}) => ({ look, seconds, ms: minutes * MIN, ...over });
const est = (look, shotSeconds, samples) => estimateLook(deepFreeze({ look, shotSeconds, samples }));

test('tables: the instant and per-line looks are real looks of the catalog', () => {
  for (const key of [...INSTANT_LOOKS, ...PER_LINE_LOOKS]) assert.ok(LOOK_KEYS.includes(key), key);
});

test('estimate: no earlier runs says "no history yet" and gives no number, whatever the look', () => {
  for (const look of ['3d', 'screen', 'clip', 'riso']) {
    for (const samples of [[], null, undefined]) {
      const out = est(look, 6, samples);
      assert.equal(out.minutes, null, look);
      assert.equal(out.label, 'no history yet', look);
      assert.equal(out.basis, 'none', look);
      assert.equal(out.samples, 0, look);
    }
  }
});

test('estimate: the median of the time per second, times the length of the shot, rounded up to whole minutes', () => {
  // 3, 6 and 30 minutes for 10 s shots: 0.3, 0.6 and 3 min per second; the median 0.6; a 20 s shot: 12 min
  const out = est('3d', 20, [run('3d', 10, 3), run('3d', 10, 30), run('3d', 10, 6)]);
  assert.equal(out.minutes, 12);
  assert.equal(out.basis, 'history');
  assert.equal(out.samples, 3);
  assert.equal(out.label, 'about 12 min from 3 earlier runs');
});

test('estimate: with an even number of runs the two middle ones are averaged; a part of a minute counts as a whole one', () => {
  const out = est('screen', 5, [run('screen', 10, 1), run('screen', 10, 2)]);
  assert.equal(out.minutes, 1); // 0.15 min per second * 5 s = 0.75 min -> 1
  assert.equal(out.label, 'about 1 min from 2 earlier runs');
  assert.equal(est('screen', 7, [run('screen', 10, 1), run('screen', 10, 2)]).minutes, 2); // 1.05 -> 2
});

test('estimate: one earlier run says "1 earlier run"', () => {
  assert.equal(est('clip', 10, [run('clip', 10, 4)]).label, 'about 4 min from 1 earlier run');
});

test('estimate: only runs of this look count', () => {
  const out = est('3d', 10, [run('screen', 10, 99), run('3d', 10, 2)]);
  assert.equal(out.samples, 1);
  assert.equal(out.minutes, 2);
});

test('estimate: failed runs and unusable samples are ignored', () => {
  const samples = [
    run('3d', 10, 50, { ok: false }),
    run('3d', 10, 50, { state: 'failed' }),
    run('3d', 10, 50, { status: 'error' }),
    { look: '3d', seconds: 10, ms: null },
    { look: '3d', seconds: 10, ms: 0 },
    { look: '3d', seconds: 0, ms: 5 * MIN },
    { look: '3d', seconds: 10, ms: -3 },
    { look: '3d', seconds: '10', ms: 5 * MIN },
    null,
    run('3d', 10, 2),
  ];
  const out = est('3d', 10, samples);
  assert.equal(out.samples, 1);
  assert.equal(out.minutes, 2);
  const allBad = est('3d', 10, samples.slice(0, 9));
  assert.equal(allBad.minutes, null);
  assert.equal(allBad.label, 'no history yet');
});

test('estimate: only the last HISTORY_KEEP runs are used (the input is oldest first)', () => {
  const old = Array.from({ length: 5 }, () => run('3d', 10, 100));
  const recent = Array.from({ length: HISTORY_KEEP }, () => run('3d', 10, 2));
  const out = est('3d', 10, [...old, ...recent]);
  assert.equal(out.samples, HISTORY_KEEP);
  assert.equal(out.minutes, 2);
  assert.equal(out.label, `about 2 min from ${HISTORY_KEEP} earlier runs`);
});

test('estimate: a run that took exactly N minutes for the shot length gives N, never N + 1 from float error', () => {
  for (let seconds = 1; seconds <= 60; seconds += 1) {
    for (let minutes = 1; minutes <= 12; minutes += 1) {
      assert.equal(est('3d', seconds, [run('3d', seconds, minutes)]).minutes, minutes, `${minutes} min for ${seconds} s`);
    }
  }
  assert.equal(est('3d', 7, [{ look: '3d', seconds: 7, ms: 60_000 }]).minutes, 1);
  assert.equal(est('riso', 4, [{ look: 'riso', ms: 3 * MIN }]).minutes, 3);
});

test('estimate: runs that carry `at` (an ISO time) are put oldest first before the last HISTORY_KEEP are kept', () => {
  const at = (n) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();
  const old = Array.from({ length: 12 }, (_, n) => run('3d', 10, 100, { at: at(n) }));
  const recent = Array.from({ length: HISTORY_KEEP }, (_, n) => run('3d', 10, 2, { at: at(100 + n) }));
  const newestFirst = [...recent].reverse().concat([...old].reverse());
  const out = est('3d', 10, newestFirst);
  assert.equal(out.samples, HISTORY_KEEP);
  assert.equal(out.minutes, 2);
  const shuffled = [old[2], recent[7], old[0], ...recent.slice(0, 7), ...old.slice(4), ...recent.slice(8), old[1], old[3]];
  assert.equal(est('3d', 10, shuffled).minutes, 2);
  const paperOld = Array.from({ length: 12 }, (_, n) => ({ look: 'riso', ms: 90 * MIN, at: at(n) }));
  const paperNew = Array.from({ length: HISTORY_KEEP }, (_, n) => ({ look: 'riso', ms: 3 * MIN, at: at(100 + n) }));
  assert.equal(est('riso', 4, [...paperNew].reverse().concat([...paperOld].reverse())).minutes, 3);
});

test('estimate: without `at` on every run the given order is kept (the last runs of the list are the newest)', () => {
  const old = Array.from({ length: 5 }, () => run('3d', 10, 100));
  const recent = Array.from({ length: HISTORY_KEEP }, () => run('3d', 10, 2));
  const partly = [...old.map((s, n) => (n ? s : { ...s, at: '2026-12-01T00:00:00.000Z' })), ...recent];
  assert.equal(est('3d', 10, partly).minutes, 2);
  const badTimes = [...old.map((s) => ({ ...s, at: 'not a time' })), ...recent.map((s) => ({ ...s, at: 'x' }))];
  assert.equal(est('3d', 10, badTimes).minutes, 2);
});

test('estimate: Your face and Text card are ready at once, with or without runs', () => {
  for (const look of ['face', 'text']) {
    for (const samples of [[], [run(look, 10, 5)]]) {
      const out = est(look, 10, samples);
      assert.deepEqual({ ...out }, { minutes: 0, label: 'ready', basis: 'instant', samples: 0 }, look);
    }
  }
});

test('estimate: Paper drawing is per line, whatever the length of the shot, with the one-run note', () => {
  const samples = [{ look: 'riso', ms: 2 * MIN }, { look: 'riso', ms: 6 * MIN }, { look: 'riso', ms: 3 * MIN }];
  const out = est('riso', 4, samples);
  assert.equal(out.minutes, 3);
  assert.equal(out.basis, 'history');
  assert.equal(out.samples, 3);
  assert.equal(out.label, 'about 3 min per line from 3 earlier runs');
  assert.equal(out.note, 'One run makes every Paper line.');
  assert.equal(est('riso', 40, samples).minutes, 3);
});

test('estimate: Paper drawing with no runs still says "no history yet" and keeps the note', () => {
  const out = est('riso', 4, []);
  assert.equal(out.minutes, null);
  assert.equal(out.label, 'no history yet');
  assert.equal(out.note, 'One run makes every Paper line.');
});

test('estimate: a shot with no known length cannot be told, even with runs', () => {
  for (const shotSeconds of [0, -2, null, undefined, Number.NaN]) {
    const out = est('3d', shotSeconds, [run('3d', 10, 2)]);
    assert.equal(out.minutes, null);
    assert.equal(out.basis, 'none');
    assert.equal(out.label, 'shot length unknown');
  }
});

test('estimate: a name that is not a look is told like any engine look: by history, else "no history yet"', () => {
  assert.equal(est('banana', 10, [run('banana', 10, 2)]).minutes, 2, 'time per second like any engine look');
  assert.equal(est('banana', 10, []).label, 'no history yet');
});

test('estimate: same input twice gives the same answer; the inputs are not changed; the answer is frozen', () => {
  const samples = deepFreeze([run('3d', 10, 2), run('3d', 10, 3)]);
  const a = estimateLook({ look: '3d', shotSeconds: 8, samples });
  assert.deepEqual(a, estimateLook({ look: '3d', shotSeconds: 8, samples }));
  assert.ok(Object.isFrozen(a));
});

test('estimate: the source uses no random numbers', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/looks/estimate.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Math\.random/);
});
