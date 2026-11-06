// review.mjs: flags from the series (pure), and a real fixture mp4 (1080x1920, 12 s): sheet pages with times, strips, 1:1 crops, and the three injected defects found.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from '../../src/reels/engine/lib/paths.mjs';
import { flagsFromSeries } from '../../src/reels/engine/lib/reviewflags.mjs';
import { review } from '../../src/reels/engine/review.mjs';
import { loadFixture } from './helpers.mjs';

const kinds = (f) => f.map((x) => x.kind);

test('flagsFromSeries: a near-static run, a low-motion stretch, a global flash and a hard luma flip are each found at the right time', () => {
  const n = 120, m = new Float32Array(n).fill(8), mz = new Float32Array(n).fill(0.5), means = new Float32Array(n + 1).fill(120);
  for (let i = 30; i < 45; i++) m[i] = 0.1;                       // 1.5 s still
  m[70] = 60; mz[70] = 0.05;                                       // a grey dip: big pixel step, no content step
  for (let i = 80; i <= n; i++) means[i] = 40;                     // luma 120 -> 40 between samples 79 and 80
  const f = flagsFromSeries({ m, mz, means });
  assert.ok(kinds(f).includes('STILL') && kinds(f).includes('FLASH') && kinds(f).includes('HARDFLIP') && kinds(f).includes('LOW2S'), JSON.stringify(f));
  assert.equal(f.find((x) => x.kind === 'STILL').t, 3.1); assert.equal(f.find((x) => x.kind === 'FLASH').t, 7.1); assert.equal(f.find((x) => x.kind === 'HARDFLIP').t, 8);
  assert.deepEqual(flagsFromSeries({ m: new Float32Array(100).fill(8), mz: new Float32Array(100).fill(0.5), means: new Float32Array(101).fill(120) }), [], 'a lively, steady video has no flags');
});

test('review on a rendered mp4: sheets with time, strips, crops, flags with beat + sheet tile', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-')), mp4 = path.join(dir, 'v.mp4');
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=5', '-f', 'lavfi', '-i', 'color=c=white:size=1080x1920:rate=30:duration=2', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=5',
    '-filter_complex', "[0][1][2]concat=n=3:v=1:a=0,eq=contrast='1-0.85*between(t,9,9.1)':eval=frame,format=yuv420p", '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', mp4], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = await review({ video: mp4, S: loadFixture(), outDir: path.join(dir, 'rv') });
  const k = kinds(out.flags);
  assert.ok(k.includes('STILL') && k.includes('FLASH') && k.includes('HARDFLIP'), JSON.stringify(out.flags));
  const still = out.flags.find((f) => f.kind === 'STILL'); assert.ok(still.t >= 5 && still.t <= 5.3 && still.dur >= 1.8, JSON.stringify(still));
  assert.equal(out.flags.find((f) => f.kind === 'FLASH').beat, 'b7');                    // 9.0 s is inside b7 (9-10.5)
  assert.equal(out.sheets, 1); assert.equal(out.size, '1080x1920');
  const files = (d) => fs.readdirSync(path.join(dir, 'rv', d));
  assert.ok(files('strips').includes('beat-b1.jpg') && files('strips').some((f) => /^ev-/.test(f)));
  assert.ok(files('crops').includes('b1-presenter.jpg') && files('crops').includes('b1-hero.jpg') && files('crops').includes('b1-headline.jpg'));
  assert.ok(fs.statSync(path.join(dir, 'rv', 'crops', 'b1-presenter.jpg')).size > 2000);
  assert.match(fs.readFileSync(path.join(dir, 'rv', 'review.md'), 'utf8'), /\*\*STILL\*\*.*sheet-01\.jpg/);
});
