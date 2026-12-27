// Every planned part of a join lasts exactly its planned frames, at 1x too: a part read with a rounded -t (29 frames
// = 0.967 s) could carry one extra frame about once in three, and every later word then showed a frame late.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpegVersion, probe } from '../src/media/ffmpeg.js';
import { joinArgs, joinTakes } from '../src/media/assemble.js';
import { frameNumbers, indexedTake } from './indexed-take-fixture.js';

const FACTS = { 'a.mp4': { hdr: false, audio: true }, 'b.mp4': { hdr: true, audio: false } };
const graphOf = (args) => args[args.indexOf('-filter_complex') + 1];
const chainsOf = (args) => graphOf(args).split(';');
const digest = (args) => crypto.createHash('sha256').update(args.join('\u0001')).digest('hex').slice(0, 16);

test('joinArgs: every part with planned frames is held to exactly those frames at 1x (n 1..120, f0 0..30)', () => {
  const wrong = [];
  for (let n = 1; n <= 120; n += 1) {
    for (let f0 = 0; f0 <= 30; f0 += 1) {
      const chain = chainsOf(joinArgs([{ file: 'a.mp4', in: f0 / 30, out: (f0 + n) / 30, f0, f1: f0 + n, frames: n }], FACTS, 'o.mp4'))[0];
      if (!chain.includes(`,tpad=stop_mode=clone:stop=2,trim=end_frame=${n},setpts=PTS-STARTPTS,`)) wrong.push(`n ${n} f0 ${f0}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('joinArgs: a part without planned frames is joined as before (no trim) and the other joins keep their arguments', () => {
  const legacy = [{ file: 'a.mp4', in: 0, out: 1 }, { file: 'b.mp4', in: 2.0333, out: 3.5 }, { file: 'a.mp4', in: 4.1, out: 5, f0: 123, f1: 150 }];
  assert.doesNotMatch(graphOf(joinArgs(legacy, FACTS, 'o.mp4')), /trim=end_frame/);
  assert.equal(digest(joinArgs(legacy, FACTS, 'o.mp4', {})), '1ee291b6f7666b86', 'legacy join: arguments as before the change');
  // Joins that already held every part to its frames (a batch, his pace): arguments as captured before the change.
  // All four taken again on 27 Dec: each take is converted and tagged BT.709 before the concat, nothing else differs.
  const planned = [
    { file: 'a.mp4', in: 0, out: 1, f0: 0, f1: 29, frames: 29 },
    { file: 'b.mp4', in: 2, out: 3.5, f0: 60, f1: 105, frames: 45 },
    { file: 'a.mp4', in: 4.1, out: 5 },
  ];
  assert.equal(digest(joinArgs(planned, FACTS, 'o.mkv', { batch: true })), 'dbb37d515d04aa24');
  assert.equal(digest(joinArgs(planned, FACTS, 'o.mkv', { batch: true, speed: 1.05 })), '7e30debfe47591fa');
  assert.equal(digest(joinArgs(planned, FACTS, 'o.mkv', { speed: 1.04 })), '7fdf9ae7e1c2521f');
});

// --- real FFmpeg: every n mod 3 x f0 mod 3 in one 1x join ---

const PARTS = [6, 7, 8].flatMap((n) => [3, 4, 5].map((f0) => ({ n, f0 }))); // n mod 3 = 0, 1, 2 x f0 mod 3 = 0, 1, 2

test('a real 1x join: each part has exactly its planned frames, starts on f0, the total is the plan, the sound is as long as the picture', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'join-1x-'));
  try {
    const take = await indexedTake(dir, { audio: true });
    const segments = PARTS.map(({ n, f0 }) => ({ file: take, in: f0 / 30, out: (f0 + n) / 30, f0, f1: f0 + n, frames: n }));
    const out = path.join(dir, 'joined.mp4');
    await joinTakes({ segments, out, preset: 'ultrafast' });
    const got = await frameNumbers(out, dir);
    const want = PARTS.flatMap(({ n, f0 }) => Array.from({ length: n }, (_, i) => f0 + i));
    assert.equal(got.length, want.length, `${got.length} frames, plan ${want.length}`);
    let at = 0;
    const wrong = [];
    for (const { n, f0 } of PARTS) {
      const mine = got.slice(at, at + n);
      if (mine.join() !== want.slice(at, at + n).join()) wrong.push(`n ${n} (mod 3 = ${n % 3}) f0 ${f0} (mod 3 = ${f0 % 3}): ${mine}`);
      at += n;
    }
    assert.deepEqual(wrong, [], 'each part: its planned frames from f0');
    const streams = (await probe(out)).streams;
    const [v, a] = [streams.find((s) => s.codec_type === 'video'), streams.find((s) => s.codec_type === 'audio')];
    assert.equal(Number(v.nb_frames), want.length, 'ffprobe agrees with the plan on the total');
    assert.ok(Math.abs(Number(a.duration) - want.length / 30) <= 0.05, `sound ${a.duration} s, picture ${want.length / 30} s`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
