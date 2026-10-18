// The finished sound is measured as it will be published (voice, music, effects and the limiter
// together) and settled at -14 LUFS, never louder than the platforms' peak limit.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capTruePeak, settleLoudness } from '../src/media/render.js';
import { audioStats, ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';

const tone = async (file, db) => ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=6', '-af', `volume=${db}dB`, '-ac', '2', '-c:a', 'pcm_s16le', file]);

test('settleLoudness: a quiet mix and a loud mix both end at -14 LUFS (±0.5), peaks under the limit; a mix already there is left alone', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-loud-'));
  try {
    // FFmpeg's tone is about -18 LUFS at 0 dB: about -22 and -6 LUFS here.
    for (const [name, db] of [['quiet', -4], ['loud', 12]]) {
      const mix = path.join(dir, `${name}.wav`);
      await tone(mix, db);
      const level = await settleLoudness(dir, mix);
      assert.ok(Math.abs(level.lufs + 14) <= 0.5, `${name}: ${level.lufs} LUFS`);
      assert.notEqual(level.file, mix, `${name}: a corrected copy`);
      const stats = await audioStats(level.file);
      assert.ok(stats.truePeakDbfs <= -1.4, `${name}: true peak ${stats.truePeakDbfs}`);
      fs.rmSync(path.join(dir, 'mix_level0.wav'), { force: true });
      fs.rmSync(path.join(dir, 'mix_level1.wav'), { force: true });
    }
    const right = path.join(dir, 'right.wav');
    await tone(right, -17.0);
    const before = (await audioStats(right)).integratedLufs;
    const same = await settleLoudness(dir, right, { target: before });
    assert.deepEqual([same.file, same.gainDb], [right, 0], 'within 0.5 LU: no extra pass');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('settleLoudness: a silent or unmeasurable mix is passed through', async () => {
  const level = await settleLoudness('unused', 'mix.wav', { measure: async () => ({ integratedLufs: Number.NaN }) });
  assert.deepEqual(level, { file: 'mix.wav', lufs: null, gainDb: 0 });
});

test('capTruePeak: a video whose AAC sound peaks over -1 dBTP gets its sound again from the mix, lower; one under is left alone', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-tp-'));
  try {
    const make = async (name, db) => {
      // FFmpeg's sine is at -18 dBFS and its copy into two channels takes 3 dB: +20.7 dB puts the peaks near -0.4 dBFS.
      const mix = path.join(dir, `${name}.wav`);
      await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=48000:d=3', '-af', `volume=${db}dB`, '-ac', '2', '-c:a', 'pcm_s16le', mix]);
      const file = path.join(dir, `${name}.mp4`);
      await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:r=30:d=3', '-i', mix, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', file]);
      return { mix, file };
    };
    const hot = await make('hot', 20.7);
    assert.ok((await audioStats(hot.file)).truePeakDbfs > -1, 'the test file starts over the limit');
    const fixed = await capTruePeak({ dir, file: hot.file, mixFile: hot.mix, total: 3 });
    assert.ok(fixed.trimDb < 0, `lowered (${fixed.trimDb} dB)`);
    assert.ok(fixed.truePeak <= -1, `true peak after the fix ${fixed.truePeak}`);
    assert.ok(Math.abs((await audioStats(hot.file)).truePeakDbfs - fixed.truePeak) < 0.05, 'the file on disk is the fixed one');
    const v = (await probe(hot.file)).streams.find((s) => s.codec_type === 'video');
    assert.deepEqual([v.codec_name, v.width, v.height], ['h264', 320, 240], 'the picture is kept');
    const calm = await make('calm', 0);
    const size = fs.statSync(calm.file).size;
    const left = await capTruePeak({ dir, file: calm.file, mixFile: calm.mix, total: 3 });
    assert.equal(left.trimDb, 0);
    assert.equal(fs.statSync(calm.file).size, size, 'not encoded again');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
