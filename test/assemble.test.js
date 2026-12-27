// The chosen parts of his takes joined into one camera clip: an exact seek per part, upright
// 1080×1920 at 30 fps, 12 ms sound fades at every cut, HDR tone-mapped; the joined length is the
// parts' lengths added up, sound and picture together.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { JOIN, joinArgs, joinedCuts, joinTakes, matchTakes } from '../src/media/assemble.js';
import { lookDiff, measureTakeLook } from '../src/media/take-measure.js';

test('joinArgs: one exact seek per part, fades at both ends, tone-mapping only for an HDR take, silence for a mute one', () => {
  const facts = { 'a.mp4': { hdr: false, audio: true }, 'b.mov': { hdr: true, audio: true }, 'c.mp4': { hdr: false, audio: false } };
  const args = joinArgs([{ file: 'a.mp4', in: 1.5, out: 3 }, { file: 'b.mov', in: 0, out: 2 }, { file: 'c.mp4', in: 4, out: 5 }], facts, 'out.mp4');
  assert.deepEqual(args.slice(0, 8), ['-threads', '2', '-ss', '1.500', '-t', '1.500', '-i', 'a.mp4'], 'each decoder on two threads: a dozen open at once stay light');
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.equal((graph.match(/zscale=t=linear/g) ?? []).length, 1, 'only the HDR take');
  assert.match(graph, /\[1:v\]setpts=PTS-STARTPTS,zscale=t=linear/);
  assert.match(graph, /afade=t=in:d=0\.012,afade=t=out:st=1\.488:d=0\.012\[a0\]/);
  assert.match(graph, /anullsrc=r=48000:cl=stereo,atrim=0:1\.000\[a2\]/, 'a take without sound gets silence');
  assert.match(graph, /\[v0\]\[a0\]\[v1\]\[a1\]\[v2\]\[a2\]concat=n=3:v=1:a=1\[v\]\[a\]$/);
  assert.equal((graph.match(/out_color_matrix=bt709,format=yuv420p,setparams=[a-z0-9_=:]+\[v\d\]/g) ?? []).length, 3, "each take goes in as BT.709");
  assert.equal(args.at(-1), 'out.mp4');
  // A part that is not whole frames long is cut to whole frames, sound and picture alike.
  const odd = joinArgs([{ file: 'a.mp4', in: 1, out: 2.51 }], facts, 'o.mp4');
  assert.equal(odd[5], '1.500');
  assert.match(odd[odd.indexOf('-filter_complex') + 1], /apad=whole_dur=1\.500,atrim=0:1\.500/);
});

async function take(file, color, seconds) {
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=${color}:s=540x960:r=60:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
}

test('joinTakes: parts of two takes become one upright 30 fps clip as long as the parts, with sound', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'join-test-'));
  try {
    const a = path.join(dir, 'a.mp4');
    const b = path.join(dir, 'b.mp4');
    await take(a, 'red', 4);
    await take(b, 'blue', 3);
    const out = path.join(dir, 'joined.mp4');
    const r = await joinTakes({ segments: [{ file: a, in: 0.5, out: 1.5 }, { file: b, in: 1, out: 2.5 }, { file: a, in: 3, out: 3.5 }], out, preset: 'ultrafast' });
    assert.equal(r.seconds, 3);
    const info = await probe(out);
    const v = info.streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([v.width, v.height, v.r_frame_rate], [JOIN.w, JOIN.h, '30/1']);
    assert.ok(info.streams.some((s) => s.codec_type === 'audio'));
    assert.ok(Math.abs(Number(info.format.duration) - 3) < 0.1, `duration ${info.format.duration}`);
    assert.ok(!fs.existsSync(`${out}.part.mp4`));
    await assert.rejects(joinTakes({ segments: [], out }), /Nothing to join/);
    // Two takes of the same colour look alike; red and blue do not.
    const [la, lb] = [await measureTakeLook(a), await measureTakeLook(b)];
    assert.equal(lookDiff(la.look, la.look), 0);
    assert.ok(lookDiff(la.look, lb.look) > 0.3);
    assert.equal(la.clipped, false);
    assert.equal(lookDiff(null, lb.look), 0.2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('matchTakes: the take the video shows most is never changed; the others are nudged towards it — only a drift, never another set-up', () => {
  const seconds = { a: 20, b: 5, c: 4 };
  const tones = { a: { y: 126, u: 128, v: 128 }, b: { y: 134, u: 125, v: 131 }, c: { y: 200, u: 100, v: 160 } };
  const m = matchTakes(tones, seconds, { a: -20, b: -25, c: -40 });
  assert.deepEqual(m.a, { gain: 1, du: 0, dv: 0, db: 0 }, 'the main take is left as it is');
  assert.deepEqual([m.b.gain, m.b.du, m.b.dv, m.b.db], [0.93, 3, -3, 5], 'a little bright, warm and quiet: nudged');
  assert.deepEqual([m.c.gain, m.c.du, m.c.dv], [1, 0, 0], 'another set-up (a different room or shirt) is not regraded');
  assert.equal(m.c.db, 12, 'but its sound level is evened out, up to 12 dB');
  const small = matchTakes({ a: { y: 126, u: 128, v: 128 }, b: { y: 128, u: 129, v: 127.5 } }, { a: 3, b: 2 }, { a: -20, b: -20.5 });
  assert.deepEqual(small.b, { gain: 1, du: 0, dv: 0, db: 0 }, 'differences too small to see or hear are left');
  assert.deepEqual(matchTakes({ a: null, b: { y: 120, u: 128, v: 128 } }, { a: 3, b: 2 }).b, { gain: 1, du: 0, dv: 0, db: 0 }, 'an unreadable main take: nothing to match to');
});

test('joinArgs and joinedCuts: a nudged take gets its lutyuv and sound gain, the others none; the joins fall at whole frames', () => {
  const facts = { 'a.mp4': { hdr: false, audio: true }, 'b.mp4': { hdr: false, audio: true } };
  const match = { 'a.mp4': { gain: 1, du: 0, dv: 0, db: 0 }, 'b.mp4': { gain: 0.93, du: 3, dv: -3, db: 5 } };
  const segs = [{ file: 'a.mp4', in: 0, out: 1 }, { file: 'b.mp4', in: 2, out: 3.51 }, { file: 'a.mp4', in: 5, out: 6 }];
  const graph = joinArgs(segs, facts, 'o.mp4', { match }).at(joinArgs(segs, facts, 'o.mp4', { match }).indexOf('-filter_complex') + 1);
  assert.equal((graph.match(/lutyuv/g) ?? []).length, 1);
  assert.match(graph, /\[1:v\][^;]*format=yuv420p,lutyuv=y='clip\(16\+\(val-16\)\*0\.93,16,235\)':u='clip\(val\+3,16,240\)':v='clip\(val\+-3,16,240\)',scale=out_range=tv:out_color_matrix=bt709,format=yuv420p,setparams=[a-z0-9_=:]+\[v1\]/);
  assert.match(graph, /\[1:a\][^;]*volume=5dB,afade=t=in/);
  assert.ok(!/\[0:a\][^;]*volume=/.test(graph), 'the main take\'s sound is untouched');
  assert.match(graph, /out_range=tv/, 'every part in TV range, so parts of full- and limited-range takes look alike');
  assert.deepEqual(joinedCuts(segs), [1, 2.5]);
  assert.deepEqual(joinedCuts([]), []);
});

/** The mean Y, U, V of a whole tiny frame of `file` at `t`. */
async function meanYuv(file, t, dir) {
  const raw = path.join(dir, `m${Math.round(t * 1000)}.yuv`);
  await ffmpeg(['-y', '-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=32:56,format=yuv420p', '-f', 'rawvideo', raw]);
  const d = fs.readFileSync(raw);
  const avg = (a, b) => d.subarray(a, b).reduce((s, x) => s + x, 0) / (b - a);
  return { y: avg(0, 1792), u: avg(1792, 2240), v: avg(2240, 2688) };
}

/** The mean loudness (dB) of `file` from `t` for `d` seconds. */
async function meanDb(file, t, d) {
  const { stderr } = await ffmpeg(['-v', 'info', '-ss', t.toFixed(3), '-t', d.toFixed(3), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']);
  return Number(stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)[1]);
}

test('joinTakes: a take the phone exposed brighter and warmer, and recorded quieter, is matched to the main take in the joined clip', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'match-test-'));
  try {
    const a = path.join(dir, 'a.mp4');
    const b = path.join(dir, 'b.mp4');
    await take(a, '0x808080', 4);
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x8c8a83:s=540x960:r=60:d=3', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:d=3', '-af', 'volume=-6dB', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', b]);
    const [ra, rb] = [await meanYuv(a, 1, dir), await meanYuv(b, 1, dir)];
    assert.ok(rb.y - ra.y > 5, `the takes differ before the join (${ra.y} vs ${rb.y})`);
    const levels = { [a]: (await measureTakeLook(a)).lufs, [b]: (await measureTakeLook(b)).lufs };
    const out = path.join(dir, 'joined.mp4');
    const r = await joinTakes({ segments: [{ file: a, in: 0.5, out: 2 }, { file: b, in: 1, out: 2 }, { file: a, in: 2.5, out: 3.5 }], out, preset: 'ultrafast', levels });
    assert.ok(r.matched[b].gain < 1 && r.matched[b].db > 4, JSON.stringify(r.matched));
    assert.deepEqual(r.matched[a], { gain: 1, du: 0, dv: 0, db: 0 });
    const [ja, jb] = [await meanYuv(out, 0.8, dir), await meanYuv(out, 2.0, dir)];
    // A flat test colour is coded to within a level or so either way: closer than 3, from ~8 before.
    for (const k of ['y', 'u', 'v']) assert.ok(Math.abs(ja[k] - jb[k]) <= 3, `${k}: ${ja[k].toFixed(1)} vs ${jb[k].toFixed(1)} after the join`);
    assert.ok(Math.abs(ja.y - jb.y) < (rb.y - ra.y) / 2, 'the brightness jump is more than halved');
    const [da, db] = [await meanDb(out, 0.3, 1), await meanDb(out, 1.65, 0.7)];
    assert.ok(Math.abs(da - db) <= 1, `sound ${da} vs ${db} dB after the join`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('joinArgs at his faster pace: picture retimed and held to exact frames, sound sped up without its pitch; a batch keeps its sound lossless', () => {
  const facts = { 'a.mp4': { hdr: false, audio: true } };
  const args = joinArgs([{ file: 'a.mp4', in: 1, out: 2, f0: 30, f1: 60, frames: 29 }], facts, 'o.mkv', { speed: 1.03, batch: true });
  assert.deepEqual(args.slice(2, 8), ['-ss', '1.000', '-t', '1.000', '-i', 'a.mp4'], 'the source part is read whole');
  const graph = args[args.indexOf('-filter_complex') + 1];
  assert.match(graph, /\[0:v\]setpts=\(PTS-STARTPTS\)\/1\.03,/);
  assert.match(graph, /fps=30,tpad=stop_mode=clone:stop=2,trim=end_frame=29,setpts=PTS-STARTPTS/);
  assert.match(graph, /atempo=1\.03,apad=whole_dur=0\.967,atrim=0:0\.967/);
  assert.deepEqual(args.slice(args.indexOf('-c:a'), args.indexOf('-c:a') + 2), ['-c:a', 'pcm_s16le']);
  assert.ok(args.includes('-bf'), 'no B-frames in a batch (joined later by copying)');
  // Never faster than 1.05; never slower than as recorded.
  assert.match(joinArgs([{ file: 'a.mp4', in: 0, out: 1 }], facts, 'o.mp4', { speed: 2 })[joinArgs([{ file: 'a.mp4', in: 0, out: 1 }], facts, 'o.mp4', { speed: 2 }).indexOf('-filter_complex') + 1], /\/1\.05,/);
  assert.equal(joinedCuts([{ in: 0, out: 1, f0: 0, f1: 30 }, { in: 2, out: 3, f0: 60, f1: 90 }], 1.05)[0], Math.round((Math.round(30 / 1.05) / 30) * 1000) / 1000);
});

test('joinTakes in batches: many parts joined a few at a time, the length exactly the parts\' frames, sound and picture together', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'batch-test-'));
  try {
    const a = path.join(dir, 'a.mp4');
    await take(a, 'green', 6);
    const parts = [[0, 21], [30, 47], [60, 90], [95, 104], [120, 150], [151, 175]].map(([f0, f1]) => ({ file: a, in: f0 / 30, out: f1 / 30, f0, f1 }));
    const out = path.join(dir, 'joined.mp4');
    const r = await joinTakes({ segments: parts, out, preset: 'ultrafast', batch: 2 });
    assert.equal(r.batches, 3);
    const frames = parts.reduce((t, p) => t + p.f1 - p.f0, 0);
    assert.equal(r.seconds, Math.round((frames / 30) * 1000) / 1000);
    const info = await probe(out);
    const v = info.streams.find((s) => s.codec_type === 'video');
    const au = info.streams.find((s) => s.codec_type === 'audio');
    assert.equal(au.codec_name, 'aac', 'the sound is encoded once, at the end');
    assert.ok(Math.abs(Number(v.duration) - frames / 30) < 0.05, `picture ${v.duration} s vs ${frames / 30}`);
    assert.ok(Math.abs(Number(au.duration) - frames / 30) < 0.06, `sound ${au.duration} s vs ${frames / 30}`);
    // At 1.05 the same parts last that much less, each its rounded share.
    const fast = path.join(dir, 'fast.mp4');
    const rf = await joinTakes({ segments: parts, out: fast, preset: 'ultrafast', batch: 4, speed: 1.05 });
    const fastFrames = parts.reduce((t, p) => t + Math.max(1, Math.round((p.f1 - p.f0) / 1.05)), 0);
    assert.equal(rf.seconds, Math.round((fastFrames / 30) * 1000) / 1000);
    const fi = await probe(fast);
    assert.ok(Math.abs(Number(fi.format.duration) - fastFrames / 30) < 0.08, `fast ${fi.format.duration} vs ${fastFrames / 30}`);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['a.mp4', 'fast.mp4', 'joined.mp4'], 'no batch files left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('joinTakes out of memory (19 Oct, his real 1080x1920 takes: a decoder could not start): fewer parts per FFmpeg, down to one, same clip', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'oom-test-'));
  try {
    const a = path.join(dir, 'a.mp4');
    await take(a, 'blue', 4);
    const parts = [[0, 15], [20, 40], [45, 60], [70, 90], [95, 110]].map(([f0, f1]) => ({ file: a, in: f0 / 30, out: f1 / 30, f0, f1 }));
    // This PC "has memory" for one decoder per FFmpeg only.
    const tried = [];
    const run = (args, opts) => {
      const inputs = args.filter((x) => x === '-i').length;
      tried.push(inputs);
      if (inputs > 1) {
        const err = new Error('ffmpeg.exe exited: Error while opening decoder: Resource temporarily unavailable');
        err.outOfMemory = true;
        return Promise.reject(err);
      }
      return ffmpeg(args, opts);
    };
    const warned = [];
    const out = path.join(dir, 'joined.mp4');
    const r = await joinTakes({ segments: parts, out, preset: 'ultrafast', run, log: (m) => warned.push(m) });
    assert.equal(r.batches, 5, 'one part per FFmpeg in the end');
    assert.deepEqual(tried.slice(0, 3), [5, 2, 1], 'all five at once, then two at a time, then one: never the same try twice');
    assert.ok(warned.some((m) => /ran out of memory with 5 parts at once: trying 2/.test(m)) && warned.some((m) => /with 2 parts at once: trying 1/.test(m)), warned.join(' | '));
    const frames = parts.reduce((t, p) => t + p.f1 - p.f0, 0);
    assert.ok(Math.abs(Number((await probe(out)).format.duration) - frames / 30) < 0.08);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['a.mp4', 'joined.mp4'], 'nothing left behind by the failed tries');
    // Anything else is not retried: it is a real error.
    const bad = () => Promise.reject(new Error('Invalid data found when processing input'));
    await assert.rejects(joinTakes({ segments: parts, out: path.join(dir, 'x.mp4'), preset: 'ultrafast', run: bad }), /Invalid data/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── 4 Nov 2026, security review L2: a finished video from OUTSIDE the app is read as a local MP4 only ─────────
// (the same care as probeMp4: a manifest named .mp4 would make FFmpeg fetch the addresses inside it).

const GOLDEN_FACTS = { 'a.mp4': { hdr: false, audio: true }, 'b.mov': { hdr: true, audio: true } };
const GOLDEN_SEGS = [{ file: 'a.mp4', in: 1.5, out: 3 }, { file: 'b.mov', in: 0, out: 2 }];
// Recorded from the code before this change: the arguments of every existing join must stay byte for byte the same.
// Recorded again on 27 Dec, when each take was first converted and tagged BT.709 before the concat: nothing else changed.
const GOLDEN_SHA256 = '292c19033fb0140bf095c43cddc52e8a2bb6d72051b2d8defe6b74dbf5b9ea93';

test('joinArgs golden: without outsideSource the arguments are byte-identical to before (sha-256 of the JSON)', async () => {
  const { createHash } = await import('node:crypto');
  const args = joinArgs(GOLDEN_SEGS, GOLDEN_FACTS, 'out.mp4', { preset: 'veryfast' });
  assert.equal(createHash('sha256').update(JSON.stringify(args)).digest('hex'), GOLDEN_SHA256);
  assert.deepEqual(joinArgs(GOLDEN_SEGS, GOLDEN_FACTS, 'out.mp4', { preset: 'veryfast', outsideSource: false }), args);
});

test('joinArgs with outsideSource: every input gets a local-file-only protocol list and is read as MP4, before its -i', () => {
  const plain = joinArgs(GOLDEN_SEGS, GOLDEN_FACTS, 'out.mp4', { preset: 'veryfast' });
  const args = joinArgs(GOLDEN_SEGS, GOLDEN_FACTS, 'out.mp4', { preset: 'veryfast', outsideSource: true });
  assert.deepEqual(args.slice(0, 12), ['-threads', '2', '-ss', '1.500', '-t', '1.500', '-protocol_whitelist', 'file', '-f', 'mp4', '-i', 'a.mp4']);
  const inputs = args.reduce((n, a, i) => (a === '-i' ? [...n, i] : n), []);
  assert.equal(inputs.length, 2);
  for (const i of inputs) assert.deepEqual(args.slice(i - 4, i), ['-protocol_whitelist', 'file', '-f', 'mp4']);
  // Nothing else changed: take the four extra words out of each input and the lists are the same.
  const stripped = args.filter((_, i) => !inputs.some((j) => i >= j - 4 && i < j));
  assert.deepEqual(stripped, plain);
});
