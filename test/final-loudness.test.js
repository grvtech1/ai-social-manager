// The finished sound is measured as it will be published (voice, music, effects and the limiter
// together) and settled at -14 LUFS, never louder than the platforms' peak limit.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { settleLoudness } from '../src/media/render.js';
import { audioStats, ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';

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
