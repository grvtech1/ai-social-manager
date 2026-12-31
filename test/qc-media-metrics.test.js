// Media metrics as QC rows (V-P1): the motion / change detector of tools/qc/muse-eval.py, ported, plus black frames,
// true peak and the first change of the hook. Warn-only: no row here is ever a "fail". Fixtures are tiny lavfi clips
// made inside this file (a few KB each) in a throw-away folder.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';
import {
  LANE_LIMITS, MAX_SECONDS, blackFrames, changeSpikes, laneOf, measureAudio, measuresOf, mediaMetricChecks, metricRows, motionStats, qualityRow, readSeries, seriesFromRaw,
} from '../src/qc/media-metrics.js';

const IDS = ['motion.mean', 'motion.low2s', 'motion.still_run', 'cuts.per_min', 'video.black_frames', 'audio.true_peak', 'hook.first_change'];
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));
const zeros = (n) => Array.from({ length: n }, () => 0);

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────────

let dir;
const clip = {};
const X264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p'];
const SRC = (name, d) => `${name}=s=180x320:r=30:d=${d},setsar=1`;
const joined = (parts) => ['-filter_complex', `${parts.map((p, i) => `${p}[v${i}]`).join(';')};${parts.map((_, i) => `[v${i}]`).join('')}concat=n=${parts.length}:v=1:a=0[out]`, '-map', '[out]'];
const make = (name, inputs, extra = []) => {
  clip[name] = path.join(dir, `${name}.mp4`);
  return ffmpeg([...inputs, ...X264, ...extra, clip[name]], { timeoutMs: 60_000 });
};
const sine = (amp) => ['-f', 'lavfi', '-i', 'color=c=gray:s=180x320:r=30:d=2', '-f', 'lavfi', '-i', `aevalsrc=${amp}*sin(2*PI*1000*t):d=2:s=48000`, '-shortest'];

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-mm-test-'));
  await make('still', ['-f', 'lavfi', '-i', 'color=c=0x4080c0:s=180x320:r=30:d=2']);
  await make('motion', ['-f', 'lavfi', '-i', 'testsrc=s=180x320:r=30:d=2']);
  await make('noise', ['-f', 'lavfi', '-i', 'nullsrc=s=90x160:r=30:d=1,geq=random(1)*255:128:128']);
  await make('black', ['-f', 'lavfi', '-i', 'color=c=black:s=180x320:r=30:d=1']);
  await make('cuts2', joined([SRC('smptebars', 1), SRC('rgbtestsrc', 1), SRC('yuvtestsrc', 1)]));
  // a 0.2 s global dim at 1.0 s and a 0.2 s global brightening at 2.0 s on one still picture: nothing in the picture changes
  await make('dimflash', ['-f', 'lavfi', '-i', "smptebars=s=180x320:r=30:d=3,lutyuv=y='val*0.3':enable='between(t,1,1.2)',lutyuv=y='clip(val+25,0,255)':enable='between(t,2,2.2)'"]);
  await make('first03', joined([SRC('smptebars', 0.3), SRC('rgbtestsrc', 1.2)]));
  await make('first08', joined([SRC('smptebars', 0.8), SRC('rgbtestsrc', 1)]));
  await make('deadfilm', joined([SRC('testsrc', 1), 'color=c=black:s=180x320:r=30:d=1,setsar=1', SRC('smptebars', 7)]));
  await make('loud', sine(0.95), ['-c:a', 'aac', '-b:a', '128k']);
  await make('quiet', sine(0.1), ['-c:a', 'aac', '-b:a', '128k']);
});
after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const measuresOfClip = async (name) => {
  const r = await readSeries(clip[name]);
  assert.equal(r.ok, true, r.reason);
  return { series: r.series, measures: measuresOf(r.series) };
};

// ── the raw frames (90x160 gray, one byte per pixel) ──────────────────────────────────────────────

test('seriesFromRaw: motion is the mean absolute step /255 units, content is the same step after each frame is normalised', () => {
  const px = 90 * 160;
  const flat = (v) => Buffer.alloc(px, v);
  const half = Buffer.concat([Buffer.alloc(px / 2, 100), Buffer.alloc(px / 2, 200)]);
  const raw = Buffer.concat([flat(100), flat(110), half, Buffer.alloc(500, 7)]);   // 500 stray bytes: not a frame
  const s = seriesFromRaw(raw);
  assert.deepEqual(s.m, [10, 50], 'frame 1 vs 0 = 10 everywhere; frame 2 vs 1 = (10 + 90) / 2');
  assert.equal(s.mz.length, 2);
  assert.equal(s.mz[0], 0, 'two flat frames have no picture to compare');
  assert.ok(Math.abs(s.mz[1] - 1) < 1e-9, 'half 100 / half 200 normalises to -1 / +1 against a flat 0');
  assert.equal(s.lumaMeans.length, 3);
  assert.ok(Math.abs(s.lumaMeans[0] - (100 - 16) / 219) < 1e-9, 'video black is Y 16, white is Y 235');
  assert.deepEqual(seriesFromRaw(Buffer.alloc(0)), { m: [], mz: [], lumaMeans: [], darkShares: [] });
});

// ── motion numbers (muse-eval.py lines 96-114) ────────────────────────────────────────────────────

test('motionStats: mean, lowest 2 s window, longest still run in seconds', () => {
  const m = [...Array(20).fill(10), ...Array(20).fill(2)];
  assert.deepEqual(motionStats(m), { mean: 6, low2s: 2, lowAt: 2, stillRunS: 0, stillAt: null });
  const withStill = [5, ...Array(10).fill(0.2), 5, 0.1, 0.1, 5];
  assert.equal(motionStats(withStill).stillRunS, 1, '10 samples under 0.5 at 10 fps = 1.0 s');
  assert.equal(motionStats(withStill).stillAt, 0.1, 'where the longest one begins');
  assert.equal(motionStats([0.1, 5, 0.1, 0.1, 5, 0.1, 0.1]).stillAt, 0.2, 'of two that are as long: the first');
});

test('motionStats: still means strictly under 0.5; a clip shorter than 2 s uses what it has; nothing gives zeros', () => {
  assert.equal(motionStats([0.5, 0.5, 0.5]).stillRunS, 0);
  assert.equal(motionStats([0.49, 0.49, 0.5, 0.49]).stillRunS, 0.2);
  assert.equal(motionStats([4, 4, 4]).low2s, 4);
  assert.deepEqual(motionStats([]), { mean: 0, low2s: 0, lowAt: null, stillRunS: 0, stillAt: null });
});

// ── changes (muse-eval.py lines 102-111, with the content rule of the Bijli gate) ─────────────────

test('changeSpikes: a step over the floor and over 2.2x its neighbourhood counts, at the time the new picture shows', () => {
  const m = zeros(30); m[9] = 40;
  assert.deepEqual(changeSpikes(m), [1]);
  const small = zeros(30); small[9] = 5.9;
  assert.deepEqual(changeSpikes(small), [], 'under the floor of 6');
  const moving = Array(40).fill(9); moving[20] = 15;
  assert.deepEqual(changeSpikes(moving), [], '15 is under 2.2 x 9 in a shot that keeps moving');
  moving[20] = 25;
  assert.deepEqual(changeSpikes(moving), [2.1]);
});

test('changeSpikes: two steps closer than 0.6 s count once, 0.7 s apart count twice', () => {
  const near = zeros(40); near[9] = 40; near[14] = 40;
  assert.deepEqual(changeSpikes(near), [1]);
  const apart = zeros(40); apart[9] = 40; apart[16] = 40;
  assert.deepEqual(changeSpikes(apart), [1, 1.7]);
});

test('changeSpikes: a step that only moves brightness is not a change, and it does not hide the real one just after it', () => {
  const m = zeros(30); m[9] = 40;
  const dim = zeros(30); dim[9] = 0.01;
  assert.deepEqual(changeSpikes(m, dim), [], 'ratio 4000 > 300: a global dim or flash');
  const real = zeros(30); real[9] = 0.5;
  assert.deepEqual(changeSpikes(m, real), [1], 'ratio 80: new picture');
  const two = zeros(30); two[9] = 40; two[11] = 40;
  const mz = zeros(30).map(() => 0.5); mz[9] = 0.001;
  assert.deepEqual(changeSpikes(two, mz), [1.2]);
});

test('black frames: mean luma under 0.02 (video black is Y 16), counted per 0.1 s sample', () => {
  const r = blackFrames([0.5, 0.01, 0, 0.5, 0.019, 0.02]);
  assert.deepEqual(r, { count: 3, seconds: 0.3, firstAt: 0.1, share: 0.5 });
  assert.deepEqual(blackFrames([0.5, 0.5]), { count: 0, seconds: 0, firstAt: null, share: 0 });
  assert.deepEqual(blackFrames([]), { count: 0, seconds: 0, firstAt: null, share: 0 });
});

test('black frames: a frame that is 95% black pixels is black too, even if one bright caption lifts its mean luma', () => {
  const px = 90 * 160;
  const frame = (dark, v) => Buffer.concat([Buffer.alloc(dark, 16), Buffer.alloc(px - dark, v)]);
  const raw = Buffer.concat([frame(px, 16), frame(Math.round(px * 0.96), 255), frame(0, 128)]);
  const s = seriesFromRaw(raw);
  assert.deepEqual(s.darkShares.map((x) => +x.toFixed(2)), [1, 0.96, 0]);
  assert.ok(s.lumaMeans[1] > 0.02, `its mean luma ${s.lumaMeans[1]} is over the black line, so the mean alone would miss it`);
  assert.deepEqual(blackFrames(s.lumaMeans, s.darkShares), { count: 2, seconds: 0.2, firstAt: 0, share: 2 / 3 });
  assert.equal(blackFrames(s.lumaMeans).count, 1, 'without the pixel shares only the mean is used');
  assert.equal(blackFrames([0.5], [0.94]).count, 0, '94% is not enough');
});

// ── real clips through ffmpeg ─────────────────────────────────────────────────────────────────────

test('a static colour has no motion, one long still run and no change', async () => {
  const { series, measures } = await measuresOfClip('still');
  assert.ok(series.m.length >= 18 && series.m.length <= 20, `2 s at 10 fps: ${series.m.length} steps`);
  assert.ok(measures.motionMean < 0.1, `mean ${measures.motionMean}`);
  assert.ok(measures.stillRunS >= 1.7, `still run ${measures.stillRunS}`);
  assert.deepEqual(measures.changeTimes, []);
  assert.equal(measures.firstChangeS, null);
});

test('testsrc moves (never still), and a noisy picture is high motion, over the engine bar of 6', async () => {
  const { measures } = await measuresOfClip('motion');   // testsrc measures about 0.9 at this size: it moves, but it is not "high"
  assert.ok(measures.motionMean > 0.3, `mean ${measures.motionMean}`);
  assert.equal(measures.stillRunS, 0);
  const noisy = await measuresOfClip('noise');
  assert.ok(noisy.measures.motionMean > 6, `mean ${noisy.measures.motionMean}`);
  assert.equal(noisy.measures.stillRunS, 0);
});

test('1 s of black is seen as black frames', async () => {
  const { measures } = await measuresOfClip('black');
  assert.ok(measures.blackSeconds >= 0.9 && measures.blackSeconds <= 1.1, `black seconds ${measures.blackSeconds}`);
  assert.equal(measures.blackFirstAt, 0);
  assert.ok(measures.blackShare > 0.9, `share of the video ${measures.blackShare}`);
  const row = byId(metricRows({ video: { ok: true, measures }, audio: { ok: false, reason: 'x' }, lane: 'C' }))['video.black_frames'];
  assert.equal(row.status, 'warn');
  assert.match(row.detail, /black picture, the first at 0\.0 s \(\d+% of the video\)/);
});

test('a clip with exactly two hard cuts has two changes, one second apart', async () => {
  const { measures } = await measuresOfClip('cuts2');
  assert.equal(measures.changeTimes.length, 2, `changes at ${measures.changeTimes}`);
  assert.ok(Math.abs(measures.changeTimes[0] - 1) <= 0.1 && Math.abs(measures.changeTimes[1] - 2) <= 0.1, `changes at ${measures.changeTimes}`);
  assert.ok(measures.cutsPerMin > 35 && measures.cutsPerMin < 45, `cuts per minute ${measures.cutsPerMin}`);
});

test('a 0.2 s global dim and a 0.2 s flash are not changes (and the clip really has big steps, so this is not vacuous)', async () => {
  const { series, measures } = await measuresOfClip('dimflash');
  assert.ok(series.m.filter((x) => x > 6).length >= 2, 'the dim and the flash move many pixels');
  assert.ok(changeSpikes(series.m).length >= 1, 'without the content rule they would count');
  assert.deepEqual(measures.changeTimes, []);
});

test('hook.first_change: a change at 0.3 s passes, at 0.8 s warns', async () => {
  const early = await measuresOfClip('first03');
  const late = await measuresOfClip('first08');
  assert.ok(early.measures.firstChangeS <= 0.5, `first change ${early.measures.firstChangeS}`);
  assert.ok(late.measures.firstChangeS > 0.5 && late.measures.firstChangeS < 1, `first change ${late.measures.firstChangeS}`);
  const rows = (m) => byId(metricRows({ video: { ok: true, measures: m }, audio: { ok: false, reason: 'x' }, lane: 'C' }))['hook.first_change'];
  assert.equal(rows(early.measures).status, 'pass');
  assert.equal(rows(late.measures).status, 'warn');
  assert.match(rows(late.measures).detail, /0\.8/);
});

test('true peak: a loud sine is over the -1.5 limit and warns, a quiet one passes, a clip with no sound is skipped', async () => {
  const loud = await measureAudio(clip.loud);
  const quiet = await measureAudio(clip.quiet);
  assert.equal(loud.ok, true, loud.reason);
  assert.ok(loud.truePeak > -1.5, `loud peak ${loud.truePeak}`);
  assert.ok(quiet.truePeak < -1.5, `quiet peak ${quiet.truePeak}`);
  const row = (a) => byId(metricRows({ video: { ok: false, reason: 'x' }, audio: a, lane: 'C' }))['audio.true_peak'];
  assert.equal(row(loud).status, 'warn');
  assert.equal(row(quiet).status, 'pass');
  const none = await measureAudio(clip.still);
  assert.equal(none.ok, false);
  assert.match(none.reason, /no sound/i);
  assert.equal(row(none).status, 'skipped');
});

// ── rows and lanes (pure) ─────────────────────────────────────────────────────────────────────────

const measuresFor = (over = {}) => ({ motionMean: 8, motionLow2s: 5, stillRunS: 0.3, cutsPerMin: 45, blackSeconds: 0, blackFirstAt: null, blackShare: 0, firstChangeS: 0.2, changeTimes: [0.2], ...over });
const rowsFor = (over, lane, audio = { ok: true, truePeak: -3 }) => byId(metricRows({ video: { ok: true, measures: measuresFor(over) }, audio, lane }));

test('the limits: lanes A and B use the engine bar, lane C the face-video numbers; all are frozen', () => {
  assert.deepEqual({ ...LANE_LIMITS.A }, { motionMean: 6, motionLow2s: 3, stillRunS: 1, cutsPerMin: 40 });
  assert.deepEqual({ ...LANE_LIMITS.B }, { ...LANE_LIMITS.A });
  assert.deepEqual({ ...LANE_LIMITS.C }, { motionMean: 4, motionLow2s: null, stillRunS: 1.5, cutsPerMin: 15 });
  assert.ok(Object.isFrozen(LANE_LIMITS) && Object.isFrozen(LANE_LIMITS.A) && Object.isFrozen(LANE_LIMITS.C));
});

test('the same video is judged by its lane: 5.0 motion, 1.2 s still, 20 cuts a minute fail the engine bar and pass a face video', () => {
  const over = { motionMean: 5, motionLow2s: 1.9, stillRunS: 1.2, cutsPerMin: 20 };
  for (const lane of ['A', 'B']) {
    const r = rowsFor(over, lane);
    assert.deepEqual(['motion.mean', 'motion.low2s', 'motion.still_run', 'cuts.per_min'].map((id) => r[id].status), ['warn', 'warn', 'warn', 'warn'], lane);
  }
  const c = rowsFor(over, 'C');
  assert.deepEqual(['motion.mean', 'motion.low2s', 'motion.still_run', 'cuts.per_min'].map((id) => c[id].status), ['pass', 'pass', 'pass', 'pass']);
  assert.match(rowsFor(over, 'A')['motion.mean'].detail, /5\.0.*\b6\b/);
  assert.match(c['motion.mean'].detail, /5\.0.*\b4\b/);
});

test('every limit is inclusive at its edge and warns just past it', () => {
  const st = (over, lane, id) => rowsFor(over, lane)[id].status;
  assert.equal(st({ motionMean: 4 }, 'C', 'motion.mean'), 'pass');
  assert.equal(st({ motionMean: 3.99 }, 'C', 'motion.mean'), 'warn');
  assert.equal(st({ stillRunS: 1.5 }, 'C', 'motion.still_run'), 'pass');
  assert.equal(st({ stillRunS: 1.6 }, 'C', 'motion.still_run'), 'warn');
  assert.equal(st({ cutsPerMin: 15 }, 'C', 'cuts.per_min'), 'pass');
  assert.equal(st({ cutsPerMin: 14.9 }, 'C', 'cuts.per_min'), 'warn');
  assert.equal(st({ motionLow2s: 3 }, 'A', 'motion.low2s'), 'pass');
  assert.equal(st({ motionLow2s: 2.9 }, 'A', 'motion.low2s'), 'warn');
  assert.equal(st({ firstChangeS: 0.5 }, 'A', 'hook.first_change'), 'pass');
  assert.equal(st({ firstChangeS: 0.6 }, 'A', 'hook.first_change'), 'warn');
  assert.equal(st({ firstChangeS: null, changeTimes: [] }, 'A', 'hook.first_change'), 'warn');
  const peak = (tp) => rowsFor({}, 'A', { ok: true, truePeak: tp })['audio.true_peak'].status;
  assert.equal(peak(-1.5), 'pass');
  assert.equal(peak(-1.49), 'warn');
  assert.equal(st({ blackSeconds: 0.1, blackFirstAt: 0 }, 'A', 'video.black_frames'), 'warn');
  assert.equal(st({}, 'A', 'video.black_frames'), 'pass');
});

test('the still part and the dullest two seconds say where they are, once that is known', () => {
  const r = rowsFor({ stillRunS: 4.2, stillAt: 12.3, motionLow2s: 1, lowAt: 20 }, 'A');
  assert.equal(r['motion.still_run'].detail, 'The longest frozen stretch is 4.2 s, at 12.3 s (wanted: 1 s or less).');
  assert.equal(r['motion.low2s'].detail, 'The quietest 2 seconds, at 20.0 s, move 1.0 (wanted: 3 or more).');
  assert.equal(rowsFor({ stillRunS: 0, stillAt: null }, 'A')['motion.still_run'].detail, 'The longest frozen stretch is 0.0 s (wanted: 1 s or less).');
});

test('warn-only: seven rows in a fixed order, never a fail or a manual, even for the worst possible video', () => {
  const worst = { motionMean: 0, motionLow2s: 0, stillRunS: 30, cutsPerMin: 0, blackSeconds: 5, blackFirstAt: 0, firstChangeS: null, changeTimes: [] };
  for (const lane of ['A', 'B', 'C']) {
    const rows = metricRows({ video: { ok: true, measures: worst }, audio: { ok: true, truePeak: 3 }, lane });
    assert.deepEqual(rows.map((r) => r.id), IDS);
    assert.ok(rows.every((r) => ['pass', 'warn'].includes(r.status)), rows.map((r) => r.status).join());
    for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ['detail', 'fix', 'group', 'id', 'label', 'status']);
    assert.ok(rows.filter((r) => r.status === 'warn').every((r) => typeof r.fix === 'string' && r.fix.length > 0));
    assert.ok(rows.filter((r) => r.status === 'pass').every((r) => r.fix === null));
  }
});

test('a video or a sound that could not be measured gives skipped rows with the reason, not an error', () => {
  const rows = metricRows({ video: { ok: false, reason: 'The video file is missing.' }, audio: { ok: false, reason: 'This video has no sound.' }, lane: 'C' });
  assert.deepEqual(rows.map((r) => r.id), IDS);
  assert.ok(rows.every((r) => r.status === 'skipped'));
  assert.match(byId(rows)['motion.mean'].detail, /video file is missing/);
  assert.match(byId(rows)['audio.true_peak'].detail, /no sound/);
});

// ── ONE combined row: at most one tick for the whole numbers block ────────────────────────────────

const OK = { ok: true, truePeak: -3 };
const quality = (over, lane = 'C', audio = OK) => qualityRow({ video: { ok: true, measures: measuresFor(over) }, audio, lane });

test('quality.numbers: one row, pass when all seven numbers are fine (nothing to fix, nothing to tick)', () => {
  const r = quality({});
  assert.deepEqual(Object.keys(r).sort(), ['detail', 'fix', 'group', 'id', 'label', 'metrics', 'status']);
  assert.equal(r.id, 'quality.numbers');
  assert.equal(r.group, 'Video');
  assert.equal(r.label, 'Video quality numbers');
  assert.equal(r.status, 'pass');
  assert.equal(r.fix, null);
  assert.equal(r.detail.split('\n').length, 7, 'one line per number');
  assert.ok(r.detail.split('\n').every((l) => l.startsWith('OK: ')));
  assert.deepEqual(Object.keys(r.metrics), IDS);
  assert.ok(Object.values(r.metrics).every((s) => s === 'pass'));
});

test('quality.numbers: one miss makes the whole row a warn; the detail names every number with its value and limit, the fix only the misses', () => {
  const r = quality({ motionMean: 3, cutsPerMin: 10 }, 'C');
  assert.equal(r.status, 'warn');
  const lines = r.detail.split('\n');
  assert.equal(lines.length, 7);
  assert.match(lines.find((l) => /Average motion/.test(l)), /^Needs work: .*3\.0.*\b4\b/);
  assert.match(lines.find((l) => /changes a minute/.test(l)), /^Needs work: .*10\.0.*\b15\b/);
  assert.equal(lines.filter((l) => l.startsWith('Needs work: ')).length, 2);
  assert.equal(r.metrics['motion.mean'], 'warn');
  assert.equal(r.metrics['cuts.per_min'], 'warn');
  assert.equal(r.metrics['motion.still_run'], 'pass');
  assert.match(r.fix, /movement/);
  assert.match(r.fix, /cuts/);
  assert.doesNotMatch(r.fix, /black/i, 'only what missed');
});

test('quality.numbers: the lane decides; the worst video is still a warn, never a fail or a manual', () => {
  assert.equal(quality({ motionMean: 5 }, 'A').status, 'warn');
  assert.equal(quality({ motionMean: 5 }, 'C').status, 'pass');
  const worst = { motionMean: 0, motionLow2s: 0, stillRunS: 30, cutsPerMin: 0, blackSeconds: 5, blackFirstAt: 0, firstChangeS: null, changeTimes: [] };
  for (const lane of ['A', 'B', 'C']) {
    const r = quality(worst, lane, { ok: true, truePeak: 3 });
    assert.equal(r.status, 'warn');
    assert.equal(r.detail.split('\n').filter((l) => l.startsWith('Needs work: ')).length, lane === 'C' ? 6 : 7);
  }
});

test('quality.numbers: a number that could not be measured is not a miss; nothing measured at all is skipped, which needs no tick', () => {
  const noSound = quality({}, 'C', { ok: false, reason: 'This video has no sound.' });
  assert.equal(noSound.status, 'pass');
  assert.ok(noSound.detail.split('\n').some((l) => /^Not checked\. .*no sound/.test(l)));
  assert.equal(noSound.metrics['audio.true_peak'], 'skipped');
  const none = qualityRow({ video: { ok: false, reason: 'The video file is missing.' }, audio: { ok: false, reason: 'The video file is missing.' }, lane: 'C' });
  assert.equal(none.id, 'quality.numbers');
  assert.equal(none.status, 'skipped');
  assert.equal(none.fix, null);
  assert.equal(none.detail, 'Not checked. The video file is missing.');
});

test('quality.numbers: frozen inputs work and each call returns a new row', () => {
  const input = deepFreeze({ video: { ok: true, measures: measuresFor({ motionMean: 1 }) }, audio: OK, lane: 'A' });
  const a = qualityRow(input);
  const b = qualityRow(input);
  assert.deepEqual(a, b);
  assert.notStrictEqual(a, b);
  assert.notStrictEqual(a.metrics, b.metrics);
});

test('nothing is changed in place: frozen inputs work, results are new objects each time, the limits stay as they were', () => {
  const series = deepFreeze({ m: [...zeros(9), 40, ...zeros(20)], mz: Array(30).fill(0.5), lumaMeans: Array(31).fill(0.5) });
  const a = measuresOf(series);
  const b = measuresOf(series);
  assert.deepEqual(a, b);
  assert.notStrictEqual(a, b);
  assert.notStrictEqual(a.changeTimes, b.changeTimes);
  const spikes = changeSpikes(series.m, series.mz);
  assert.notStrictEqual(spikes, changeSpikes(series.m, series.mz));
  const input = deepFreeze({ video: { ok: true, measures: measuresFor() }, audio: { ok: true, truePeak: -3 }, lane: 'C' });
  const r1 = metricRows(input);
  const r2 = metricRows(input);
  assert.deepEqual(r1, r2);
  assert.notStrictEqual(r1, r2);
  assert.notStrictEqual(r1[0], r2[0]);
  assert.deepEqual({ ...LANE_LIMITS.C }, { motionMean: 4, motionLow2s: null, stillRunS: 1.5, cutsPerMin: 15 });
});

// ── never kills a QC run ──────────────────────────────────────────────────────────────────────────

test('a missing file, a file ffmpeg cannot read and an unknown lane never throw', async () => {
  const missing = await readSeries(path.join(dir, 'nope.mp4'));
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /missing/i);
  fs.writeFileSync(path.join(dir, 'broken.mp4'), 'this is not a video');
  const broken = await readSeries(path.join(dir, 'broken.mp4'));
  assert.equal(broken.ok, false);
  assert.match(broken.reason, /could not be read/i);
  const audioBroken = await measureAudio(path.join(dir, 'broken.mp4'));
  assert.equal(audioBroken.ok, false);

  const rows = await mediaMetricChecks({ render: { video_path: path.join(dir, 'nope.mp4') }, lane: 'C' });
  assert.deepEqual(rows.map((r) => r.id), ['quality.numbers']);
  assert.equal(rows[0].status, 'skipped');
  assert.match(rows[0].detail, /^Not checked\. The video file is missing\.$/);
  const logged = [];
  const unreadable = await mediaMetricChecks({ render: { video_path: path.join(dir, 'broken.mp4') }, lane: 'A', log: (line) => logged.push(line) });
  assert.deepEqual(unreadable.map((r) => [r.id, r.status]), [['quality.numbers', 'skipped']], 'a file that is not a video: one skipped row');
  assert.ok(logged.some((l) => /^media metrics: The video could not be read/.test(l)), `the technical reason goes to the log: ${logged}`);
  const film = await mediaMetricChecks({ render: { video_path: path.join(dir, 'broken.mp4') }, lane: null, log: (line) => logged.push(line) });
  assert.deepEqual(film.map((r) => [r.id, r.status]), [['video.black_frames', 'skipped']], 'a finished film nobody could look at says so');
  assert.deepEqual(await mediaMetricChecks({ render: null, lane: 'C' }).then((r) => r.map((x) => x.status)), ['skipped']);
});

test('a finished film has no lane: only black and frozen picture are looked for, with the limits of his posted films', async () => {
  const of = async (name, more = {}) => Object.fromEntries((await mediaMetricChecks({ render: { video_path: clip[name], ...more }, lane: null })).map((r) => [r.id, r]));
  const dead = await of('deadfilm');
  assert.deepEqual(Object.keys(dead), ['video.black_frames', 'motion.still_run']);
  assert.equal(dead['video.black_frames'].status, 'warn');
  assert.match(dead['video.black_frames'].detail, /^1\.\d s of black picture, the first at 1\.\d s/);
  assert.equal(dead['motion.still_run'].status, 'warn');
  assert.match(dead['motion.still_run'].detail, /frozen stretch is [67]\.\d s, at [12]\.\d s \(wanted: 6 s/);
  const fine = await of('still', { video_sha256: 'a' });
  assert.deepEqual(Object.values(fine).map((r) => r.status), ['pass', 'pass'], '2 s of the same picture is how his videos look');
  assert.equal((await of('deadfilm', { video_sha256: 'a' }))['motion.still_run'].status, 'pass', 'the same file (its hash) is measured once');
});

test('mediaMetricChecks on a real clip: one row, and the lane picks the limits', async () => {
  const forA = await mediaMetricChecks({ render: { video_path: clip.still }, lane: 'A' });
  const forC = await mediaMetricChecks({ render: { video_path: clip.still }, lane: 'C' });
  assert.equal(forA.length, 1);
  assert.equal(forC.length, 1);
  assert.equal(forA[0].status, 'warn');
  assert.match(forA[0].detail, /Average motion is 0\.0 \(wanted: 6 or more\)/);
  assert.match(forC[0].detail, /Average motion is 0\.0 \(wanted: 4 or more\)/);
  assert.equal(forA[0].metrics['audio.true_peak'], 'skipped', 'no sound track in this clip');
});

test('an abort during ffmpeg is passed on, never swallowed as a skipped row', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const aborted = { signal: ctrl.signal, active: true, ownsLease: () => true };
  await assert.rejects(withJobContext(aborted, () => readSeries(clip.still)), { name: 'AbortError' });
  await assert.rejects(withJobContext(aborted, () => measureAudio(clip.loud)), { name: 'AbortError' });
  await assert.rejects(withJobContext(aborted, () => mediaMetricChecks({ render: { video_path: clip.still }, lane: 'C' })), { name: 'AbortError' });
  const lost = { signal: new AbortController().signal, active: false, ownsLease: () => false };
  await assert.rejects(withJobContext(lost, () => readSeries(clip.still)), { code: 'job_obsolete' });
  // a job that is not aborted still reads the clip
  const live = { signal: new AbortController().signal, active: true, ownsLease: () => true };
  assert.equal((await withJobContext(live, () => readSeries(clip.still))).ok, true);
});

test('a video longer than the cap is refused with a plain message before its frames are read', async () => {
  assert.equal(MAX_SECONDS, 600);
  const over = await readSeries(clip.still, { maxSeconds: 1 });
  assert.equal(over.ok, false);
  assert.equal(over.reason, 'The video is longer than 1 seconds, so its numbers were not measured.');
  assert.equal((await readSeries(clip.still, { maxSeconds: 5 })).ok, true, 'a 2 s clip is inside a 5 s cap');
});

// ── which lane an item is ─────────────────────────────────────────────────────────────────────────

test('laneOf: a lane written by the engine wins, his own recording is lane C, anything else has no lane yet', () => {
  assert.equal(laneOf({ timings: { lane: 'A' }, recorded: true }), 'A');
  assert.equal(laneOf({ timings: { lane: 'b' }, recorded: false }), 'B');
  assert.equal(laneOf({ timings: {}, recorded: true }), 'C');
  assert.equal(laneOf({ timings: { lane: 'Z' }, recorded: false }), null);
  assert.equal(laneOf({ timings: { lane: 'toString' }, recorded: false }), null);
  assert.equal(laneOf({ timings: null, recorded: false }), null);
  assert.equal(laneOf(), null);
});

// ── wired into runQc ──────────────────────────────────────────────────────────────────────────────

test('runQc adds the seven rows for a recorded video (lane C) and for a marked lane, black and frozen picture only for a finished film', async () => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const { newId, parseJson } = await import('../src/core/util.js');
  const { paths } = await import('../src/config.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { runQc } = await import('../src/qc/run.js');
  const db = freshDb();
  const settings = settingsFor(db);
  const filed = (tts, timings) => {
    const idea = getIdea('token-basics');
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar, language: 'hinglish' });
    const version = addVersion(db, item.id, structuredClone(packageFromIdea(idea, settings)), { createdBy: 'import' });
    const renderId = newId('rnd');
    const rdir = path.join(paths.media, item.id, renderId);
    fs.mkdirSync(rdir, { recursive: true });
    const video = path.join(rdir, 'final.mp4');
    fs.copyFileSync(clip.still, video);
    db.run(`INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, timings_json, created_at, finished_at)
            VALUES (?, ?, ?, 'succeeded', ?, ?, 'sha', 2, ?, ?, datetime('now'), datetime('now'))`, renderId, item.id, version.id, rdir, video, tts, JSON.stringify(timings));
    return item.id;
  };
  const rowsOf = async (id) => {
    await runQc({ db, settings, contentId: id, recheck: false });
    return parseJson(db.get('SELECT checks_json FROM qc_reports WHERE content_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', id).checks_json, []);
  };
  const media = (rows) => rows.filter((c) => c.id === 'quality.numbers');
  const separate = (rows) => rows.filter((c) => IDS.includes(c.id));

  const recordedAll = await rowsOf(filed('upload', { scenes: [] }));
  const recorded = media(recordedAll);
  assert.equal(recorded.length, 1, 'ONE row for the whole numbers block');
  assert.deepEqual(separate(recordedAll), [], 'no separate row per number: no tick per number');
  assert.equal(recorded[0].status, 'warn', 'a still colour misses the motion limit');
  assert.match(recorded[0].detail, /wanted: 4 or more/, 'his recording is lane C: the face-video limit');

  const markedAll = await rowsOf(filed('indicf5-clone', { scenes: [], lane: 'A' }));
  assert.equal(media(markedAll).length, 1);
  assert.deepEqual(separate(markedAll), []);
  assert.match(media(markedAll)[0].detail, /wanted: 6 or more/, 'lane A: the engine bar');

  const noneAll = await rowsOf(filed('indicf5-clone', { scenes: [] }));
  assert.deepEqual(media(noneAll), [], 'no lane known: no numbers row');
  assert.deepEqual(separate(noneAll).map((c) => [c.id, c.status]), [['video.black_frames', 'pass'], ['motion.still_run', 'pass']], 'only black and frozen picture');

  // a skipped row can never ask for a tick: the report result ignores it
  const { summarise } = await import('../src/qc/checks.js');
  assert.equal(summarise([{ id: 'quality.numbers', status: 'skipped' }]), 'pass');
});
