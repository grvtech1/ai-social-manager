// v2.2 P05 Performance rule (playback measurement): the pure statistics behind scripts/acceptance/playback-measure.mjs.
// 50 warm seeks and three section runs are summarised as p50, p95, max and the dropped-frame share. Limits written in the
// master prompt v2.2: p95 seek <= 250 ms, dropped frames under 2%. A seek that never lands is a failure and is never
// left out of the numbers. Nothing here starts a browser or reads a file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, MIN_FOR_P95, percentile, summarizeSeeks, summarizeDrops, seekPositions, overallVerdict } from '../scripts/acceptance/playback-stats.mjs';

const landed = (ms) => ({ ok: true, ms });
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('the limits are the ones the master prompt v2.2 writes', () => {
  assert.equal(LIMITS.seekP95Ms, 250);
  assert.equal(LIMITS.dropShare, 0.02);
  assert.ok(Object.isFrozen(LIMITS));
});

test('percentile: nearest rank on sorted values, null when there is nothing', () => {
  const v = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(percentile(v, 50), 50);
  assert.equal(percentile(v, 95), 100);
  assert.equal(percentile(v, 10), 10);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([], 95), null);
});

test('50 landed seeks: p50, p95 and max are exact and the verdict follows the 250 ms limit', () => {
  const s = summarizeSeeks(range(50, (i) => landed(10 + i)), { planned: 50 }); // 10..59 ms
  assert.deepEqual([s.count, s.landed, s.failed], [50, 50, 0]);
  assert.equal(s.p50Ms, 34); // rank 25
  assert.equal(s.p95Ms, 57); // rank 48
  assert.equal(s.maxMs, 59);
  assert.equal(s.p95Reliable, true);
  assert.equal(s.verdict, 'PASS');
});

test('a p95 above the limit fails, exactly the limit passes', () => {
  const slow = summarizeSeeks(range(50, (i) => landed(i < 40 ? 100 : 300)), { planned: 50 });
  assert.equal(slow.p95Ms, 300);
  assert.equal(slow.verdict, 'FAIL');
  const edge = summarizeSeeks(range(50, () => landed(250)), { planned: 50 });
  assert.equal(edge.verdict, 'PASS');
});

test('a timeout counts as a failure: it is in the count, the max is unknown and the verdict fails', () => {
  const raw = [...range(49, () => landed(20)), { ok: false, reason: 'timeout' }];
  const s = summarizeSeeks(raw, { planned: 50 });
  assert.deepEqual([s.count, s.landed, s.failed], [50, 49, 1]);
  assert.deepEqual(s.failures, { timeout: 1 });
  assert.equal(s.p95Ms, 20); // rank 48 still landed
  assert.equal(s.maxMs, null); // the worst seek never landed
  assert.equal(s.verdict, 'FAIL');
});

test('more than 5% that never land puts the failure inside p95: p95 is null, not a smaller number', () => {
  const raw = [...range(46, () => landed(20)), ...range(4, () => ({ ok: false, reason: 'timeout' }))];
  const s = summarizeSeeks(raw, { planned: 50 });
  assert.equal(s.p95Ms, null);
  assert.equal(s.verdict, 'FAIL');
});

test('missing samples (fewer than planned) are failures called "missing", never dropped from the count', () => {
  const s = summarizeSeeks(range(45, () => landed(30)), { planned: 50 });
  assert.equal(s.count, 50);
  assert.equal(s.failed, 5);
  assert.deepEqual(s.failures, { missing: 5 });
  assert.equal(s.verdict, 'FAIL');
});

test('null, undefined, NaN, negative and non-number samples are failures with a reason', () => {
  const s = summarizeSeeks([landed(10), null, undefined, Number.NaN, -3, 'x', { ok: true, ms: Number.NaN }, { ok: false }], { planned: 8 });
  assert.equal(s.landed, 1);
  assert.equal(s.failed, 7);
  assert.deepEqual(s.failures, { missing: 2, invalid: 4, failed: 1 }); // null+undefined; NaN, -3, 'x', ok with NaN; ok:false with no reason
  assert.equal(s.verdict, 'FAIL');
});

test('plain numbers are accepted as landed times', () => {
  const s = summarizeSeeks(range(MIN_FOR_P95, () => 40), { planned: MIN_FOR_P95 });
  assert.equal(s.p95Ms, 40);
  assert.equal(s.verdict, 'PASS');
});

test('few samples: the numbers are shown but p95 is marked not reliable and a pass is not claimed', () => {
  const s = summarizeSeeks([landed(100), landed(150), landed(200)]);
  assert.equal(s.count, 3);
  assert.equal(s.p95Ms, 200);
  assert.equal(s.p95Reliable, false);
  assert.equal(s.verdict, 'TOO FEW');
  const bad = summarizeSeeks([landed(900)]);
  assert.equal(bad.verdict, 'FAIL'); // a number over the limit is a fail however few
});

test('no samples at all: no numbers and NO DATA, never a pass', () => {
  const s = summarizeSeeks([], { planned: 0 });
  assert.deepEqual([s.count, s.p50Ms, s.p95Ms, s.maxMs], [0, null, null, null]);
  assert.equal(s.verdict, 'NO DATA');
  assert.equal(summarizeSeeks(undefined).verdict, 'NO DATA');
});

test('summarising does not change its input', () => {
  const raw = Object.freeze([landed(50), landed(10), landed(30)].map(Object.freeze));
  assert.doesNotThrow(() => summarizeSeeks(raw, { planned: 3 }));
  assert.deepEqual(raw.map((r) => r.ms), [50, 10, 30]);
});

test('a limit can be given for another check; the default is the written one', () => {
  const s = summarizeSeeks(range(50, () => landed(100)), { planned: 50, limitMs: 50 });
  assert.equal(s.limitMs, 50);
  assert.equal(s.verdict, 'FAIL');
  assert.equal(summarizeSeeks(range(50, () => landed(1)), { planned: 50 }).limitMs, 250);
});

test('dropped frames: the share is dropped / total over all runs, and 2% itself fails (the rule says under 2%)', () => {
  const ok = summarizeDrops([{ ok: true, dropped: 1, total: 300 }, { ok: true, dropped: 0, total: 300 }, { ok: true, dropped: 2, total: 300 }]);
  assert.deepEqual([ok.runs, ok.measured, ok.failed, ok.unsupported], [3, 3, 0, 0]);
  assert.equal(ok.dropped, 3);
  assert.equal(ok.total, 900);
  assert.ok(Math.abs(ok.share - 3 / 900) < 1e-12);
  assert.equal(ok.verdict, 'PASS');
  const edge = summarizeDrops([{ ok: true, dropped: 6, total: 300 }]);
  assert.equal(edge.share, 0.02);
  assert.equal(edge.verdict, 'FAIL');
});

test('dropped frames: a run that never finished is a failed run and fails the check, whatever the others say', () => {
  const d = summarizeDrops([{ ok: true, dropped: 0, total: 300 }, { ok: false, reason: 'timeout' }, { ok: true, dropped: 0, total: 300 }]);
  assert.equal(d.failed, 1);
  assert.deepEqual(d.failures, { timeout: 1 });
  assert.equal(d.share, 0);
  assert.equal(d.verdict, 'FAIL');
});

test('dropped frames: a browser with no counters (total 0, missing numbers) is UNSUPPORTED, not a pass', () => {
  const d = summarizeDrops([{ ok: true, dropped: 0, total: 0 }, { ok: true }, null]);
  assert.equal(d.measured, 0);
  assert.equal(d.unsupported, 3);
  assert.equal(d.share, null);
  assert.equal(d.verdict, 'UNSUPPORTED');
  assert.equal(summarizeDrops([]).verdict, 'NO DATA');
  assert.equal(summarizeDrops(undefined).verdict, 'NO DATA');
});

test('dropped frames: per-run shares are listed, and impossible counts (dropped above total) are unsupported', () => {
  const d = summarizeDrops([{ ok: true, dropped: 3, total: 300 }, { ok: true, dropped: 9, total: 3 }]);
  assert.equal(d.measured, 1);
  assert.equal(d.unsupported, 1);
  assert.equal(d.perRun[0].share, 0.01);
  assert.equal(d.perRun[1], null);
});

test('seek positions: the same seed gives the same places, another seed other ones, all inside the video and apart', () => {
  const a = seekPositions({ seed: 7, count: 50, duration: 60 });
  const b = seekPositions({ seed: 7, count: 50, duration: 60 });
  const c = seekPositions({ seed: 8, count: 50, duration: 60 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(a.length, 50);
  for (const [i, t] of a.entries()) {
    assert.ok(t >= 0.5 && t <= 59.5, `inside the video: ${t}`);
    if (i > 0) assert.ok(Math.abs(t - a[i - 1]) >= 1, `a real move between seeks: ${a[i - 1]} -> ${t}`);
  }
});

test('seek positions: a video too short for the count or the gap is refused in plain words', () => {
  assert.throws(() => seekPositions({ seed: 1, count: 5, duration: 1 }), /too short/);
  assert.throws(() => seekPositions({ seed: 1, count: 0, duration: 60 }), /count/);
  assert.throws(() => seekPositions({ seed: 1, count: 3, duration: Number.NaN }), /duration/);
});

test('overall verdict: one FAIL fails, anything unmeasured is INCOMPLETE, all PASS passes', () => {
  assert.equal(overallVerdict(['PASS', 'PASS']), 'PASS');
  assert.equal(overallVerdict(['PASS', 'FAIL', 'UNSUPPORTED']), 'FAIL');
  assert.equal(overallVerdict(['PASS', 'UNSUPPORTED']), 'INCOMPLETE');
  assert.equal(overallVerdict(['TOO FEW', 'PASS']), 'INCOMPLETE');
  assert.equal(overallVerdict(['NO DATA']), 'INCOMPLETE');
  assert.equal(overallVerdict([]), 'INCOMPLETE');
});
