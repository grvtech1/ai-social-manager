// Jump cuts in the sound: cut sample-exactly on the 30 fps grid (picture and sound keep the same
// slices) and faded out and in over 12 ms at every join, so a cut never clicks.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyCuts, CUT_FADE, cutSamples, wavBytes } from '../src/media/tighten.js';
import { ffmpeg, ffmpegVersion, probe } from '../src/media/ffmpeg.js';

const RATE = 48000;
const FADE = Math.round(CUT_FADE * RATE);

test('cutSamples: the kept parts back to back, sample-exact; every join fades to silence and back; the outer edges untouched', () => {
  const input = new Int16Array(RATE).fill(10000);
  const out = cutSamples(input, [[0, 0.2], [0.5, 1]]);
  assert.equal(out.length, 0.7 * RATE, 'exactly the kept samples');
  const join = 0.2 * RATE;
  assert.deepEqual([out[join - 1], out[join]], [0, 0], 'silent on both sides of the join');
  assert.equal(out[join - FADE - 1], 10000, 'full level before the fade');
  assert.equal(out[join + FADE], 10000, 'and after it');
  assert.deepEqual([out[0], out.at(-1)], [10000, 10000], 'the start and end of the recording are not faded');
  let step = 0;
  for (let i = 1; i < out.length; i += 1) step = Math.max(step, Math.abs(out[i] - out[i - 1]));
  assert.ok(step <= Math.ceil(10000 / FADE) + 1, `no jump bigger than a fade step (${step})`);
  assert.equal(input[RATE * 0.2], 10000, 'the input is not changed');
});

test('cutSamples: a part shorter than two fades gets shorter fades; a part past the end of the sound is clipped to it', () => {
  const input = new Int16Array(RATE).fill(-8000);
  const out = cutSamples(input, [[0, 0.1], [0.5, 0.505], [0.9, 1.4]]);
  assert.equal(out.length, 4800 + 240 + 4800);
  const mid = out.subarray(4800, 5040);
  assert.deepEqual([mid[0], mid.at(-1)], [0, 0]);
  assert.ok(Math.min(...mid) <= -7900, 'the short part still reaches full level in its middle');
});

test('wavBytes: a 16-bit mono WAV FFmpeg reads back with the same length', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-wav-'));
  try {
    const file = path.join(dir, 'x.wav');
    fs.writeFileSync(file, wavBytes(new Int16Array(RATE * 2)));
    const info = await probe(file);
    const a = info.streams.find((s) => s.codec_type === 'audio');
    assert.deepEqual([a.codec_name, Number(a.sample_rate), a.channels], ['pcm_s16le', RATE, 1]);
    assert.ok(Math.abs(Number(info.format.duration) - 2) < 0.001);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a gap in a recording\'s sound timestamps is filled with silence: the sound stays in step with the picture', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const { normaliseWav } = await import('../src/media/tts.js');
  const { soundArgs } = await import('../src/cloud/asr-kaggle.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-gap-'));
  try {
    // 2 s of tone whose timestamps jump by 0.5 s at 1 s (as a phone recording can): 2.5 s of time.
    const gap = path.join(dir, 'gap.mkv');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:d=2', '-af', "asetpts='PTS+gte(T,1)*0.5/TB'", '-c:a', 'pcm_s16le', gap]);
    const wav = path.join(dir, 'n.wav');
    await normaliseWav(gap, wav);
    assert.ok(Math.abs(Number((await probe(wav)).format.duration) - 2.5) < 0.03, 'the half second is kept as silence');
    const flac = path.join(dir, 't.flac');
    await ffmpeg(soundArgs(gap, flac));
    assert.ok(Math.abs(Number((await probe(flac)).format.duration) - 2.5) < 0.03, 'and in the sound sent for transcription');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('applyCuts: a cut through a loud tone leaves no click (the join is faded); picture and sound stay the same length', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-cut-'));
  try {
    const wav = path.join(dir, 'tone.wav');
    const video = path.join(dir, 'clip.mp4');
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=210:sample_rate=48000:d=3', '-af', 'volume=0.7', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x284:r=30:d=3', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', video]);
    const segs = [[0, 1.1], [1.6, 2.3], [2.5, 3]];
    const out = await applyCuts({ dir, wav, video, segs });
    const raw = path.join(dir, 'back.s16');
    await ffmpeg(['-y', '-v', 'error', '-i', out.wav, '-f', 's16le', '-c:a', 'pcm_s16le', raw]);
    const bytes = fs.readFileSync(raw);
    const s = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    assert.equal(s.length, Math.round(2.3 * RATE), 'exactly the kept samples');
    for (const j of [1.1 * RATE, 1.8 * RATE].map(Math.round)) assert.ok(Math.abs(s[j - 1]) < 60 && Math.abs(s[j]) < 60, `silent at the join ${j}`);
    const v = Number((await probe(out.video)).format.duration);
    assert.ok(Math.abs(v - 2.3) < 0.04, `video ${v}`);
    assert.ok(!fs.existsSync(path.join(dir, 'narration_cut.s16')), 'the plain samples are removed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
