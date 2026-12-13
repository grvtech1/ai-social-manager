// Editor 3b: the render's sound graph (voice, music, sound effects -> limiter) and his per-video level trims.
// Golden: with no trims the graph is byte-for-byte the one finalMux built before (the strings below are copied from it).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audioMixGraph, mixTrims, MIX_RANGE, LIMITER, VOICE_STEREO } from '../src/media/audio-mix.js';
import { VOICE_STEREO as RENDER_VOICE_STEREO } from '../src/media/render.js';
import { ffmpeg, ffmpegVersion, audioStats } from '../src/media/ffmpeg.js';

const VS = 'aformat=channel_layouts=mono,pan=stereo|c0=0.70711*c0|c1=0.70711*c0';
const LIM = 'alimiter=limit=0.79:attack=1:release=50:level=false';
const production = (extra = {}) => ({ music: { enabled: true, assetId: 'm', volumeDb: -22, fadeIn: 1 }, sfx: { enabled: true, volumeDb: -3 }, ...extra });
const SOUNDS = [{ input: 3, tag: 'w', delays: [880, 4880] }, { input: 4, tag: 'p', delays: [0] }];
const loud = 'volume=4.5dB';

const GOLDEN_FULL = `[1:a]aresample=48000,${VS},asplit=2[vo][sc];[2:a]aresample=48000,volume=-22dB,afade=t=in:d=1[m];[m][sc]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[duck];[vo][duck]amix=inputs=2:duration=first:normalize=0,volume=4.5dB[pre]`
  + ';[3:a]aresample=48000,volume=-3dB,asplit=2[w0][w1];[w0]adelay=delays=880:all=1[wd0];[w1]adelay=delays=4880:all=1[wd1]'
  + ';[4:a]aresample=48000,volume=-3dB,asplit=1[p0];[p0]adelay=delays=0:all=1[pd0]'
  + `;[pre][wd0][wd1][pd0]amix=inputs=4:duration=first:normalize=0,${LIM}[a]`;
const GOLDEN_VOICE = `[1:a]aresample=48000,${VS},volume=4.5dB[pre];[pre]${LIM}[a]`;

test('golden: no trims gives exactly the graph the render built before (music + effects, and voice only)', () => {
  assert.equal(VOICE_STEREO, VS);
  assert.equal(RENDER_VOICE_STEREO, VS, 'render.js still exports the same voice filter');
  assert.equal(LIMITER, LIM);
  assert.equal(audioMixGraph({ production: production(), total: 30, loud, music: true, sounds: SOUNDS }), GOLDEN_FULL);
  assert.equal(audioMixGraph({ production: production(), total: 30, loud, music: false, sounds: [] }), GOLDEN_VOICE);
});

test('golden: all-zero trims and an empty mix are the same as no mix', () => {
  for (const mix of [undefined, {}, { voiceDb: 0, musicDb: 0, sfxDb: 0 }]) {
    assert.equal(audioMixGraph({ production: production({ ...(mix ? { mix } : {}) }), total: 30, loud, music: true, sounds: SOUNDS }), GOLDEN_FULL);
  }
});

test('music -12 dB and voice +2 dB: music level adds, voice gain only on the voice (not the ducking key)', () => {
  const graph = audioMixGraph({ production: production({ mix: { voiceDb: 2, musicDb: -12 } }), total: 30, loud, music: true, sounds: [] });
  assert.match(graph, /\[2:a\]aresample=48000,volume=-34dB,afade/);
  assert.match(graph, /asplit=2\[vo\]\[sc\]/);
  assert.match(graph, /\[vo\]volume=2dB\[vt\];\[vt\]\[duck\]amix=inputs=2/);
  assert.match(graph, /\[m\]\[sc\]sidechaincompress/, 'the ducking key is the untrimmed voice');
  assert.ok(graph.endsWith(`;[pre]${LIM}[a]`));
});

test('effects trim adds to the effects level; voice trim with no music sits after the measured gain', () => {
  const fx = audioMixGraph({ production: production({ mix: { sfxDb: -6 } }), total: 30, loud, music: false, sounds: SOUNDS });
  assert.equal((fx.match(/volume=-9dB,asplit/g) ?? []).length, 2);
  const voice = audioMixGraph({ production: production({ mix: { voiceDb: -4 } }), total: 30, loud, music: false, sounds: [] });
  assert.equal(voice, `[1:a]aresample=48000,${VS},volume=4.5dB,volume=-4dB[pre];[pre]${LIM}[a]`);
});

test('mixTrims clamps to the safe range and ignores anything that is not a number', () => {
  assert.deepEqual(MIX_RANGE, { voice: { min: -6, max: 6 }, music: { min: -24, max: 6 }, sfx: { min: -24, max: 6 } });
  assert.deepEqual(mixTrims(undefined), { voice: 0, music: 0, sfx: 0 });
  assert.deepEqual(mixTrims({ voiceDb: 40, musicDb: -100, sfxDb: 'loud' }), { voice: 6, music: -24, sfx: 0 });
  assert.deepEqual(mixTrims({ voiceDb: -2.26, musicDb: Number.NaN, sfxDb: 3 }), { voice: -2.3, music: 0, sfx: 3 });
});

test('ffmpeg runs the trimmed graph, and the voice-vs-music balance moves the expected way', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mix-'));
  try {
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=300:duration=2:sample_rate=48000', '-ac', '1', 'v.wav'], { cwd: dir });
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=3000:duration=2:sample_rate=48000', '-ac', '2', 'm.wav'], { cwd: dir });
    const run = async (mix, out) => {
      const graph = audioMixGraph({ production: production({ mix, music: { volumeDb: -10 } }), total: 2, loud: 'volume=0dB', music: true, sounds: [] });
      await ffmpeg(['-y', '-i', 'v.wav', '-i', 'v.wav', '-i', 'm.wav', '-filter_complex', graph, '-map', '[a]', '-t', '2', out], { cwd: dir });
      // the 3 kHz music measured alone through a high-pass, the 300 Hz voice through a low-pass
      const band = async (f) => { const tmp = path.join(dir, `b-${f}-${out}`); await ffmpeg(['-y', '-i', out, '-af', f, tmp], { cwd: dir }); return (await audioStats(tmp)).integratedLufs; };
      return { music: await band('highpass=f=1500,highpass=f=1500'), voice: await band('lowpass=f=600,lowpass=f=600') };
    };
    const plain = await run(undefined, 'a.wav');
    const moved = await run({ voiceDb: 2, musicDb: -12 }, 'b.wav');
    assert.ok(moved.voice - plain.voice > 1.5, `voice rose ${moved.voice - plain.voice}`);
    assert.ok(plain.music - moved.music > 10, `music fell ${plain.music - moved.music}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
