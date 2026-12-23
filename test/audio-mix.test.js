// Editor 3b: the render's sound graph (voice, music, sound effects -> limiter) and his per-video level trims.
// Golden: with no trims the graph is byte-for-byte the one finalMux built before (the strings below are copied from it).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audioMixGraph, mixTrims, MIX_RANGE, LIMITER, placeSounds, VOICE_STEREO, voiceLift, musicGainDb, musicMatchDb } from '../src/media/audio-mix.js';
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

test('music -12 dB and voice -2 dB: music level adds, voice gain only on the voice (not the ducking key)', () => {
  const graph = audioMixGraph({ production: production({ mix: { voiceDb: -2, musicDb: -12 } }), total: 30, loud, music: true, sounds: [] });
  assert.match(graph, /\[2:a\]aresample=48000,volume=-34dB,afade/);
  assert.match(graph, /asplit=2\[vo\]\[sc\]/);
  assert.match(graph, /\[vo\]volume=-2dB\[vt\];\[vt\]\[duck\]amix=inputs=2/);
  assert.match(graph, /\[m\]\[sc\]sidechaincompress/, 'the ducking key is the untrimmed voice');
  assert.ok(graph.endsWith(`;[pre]${LIM}[a]`));
});

test('a louder voice never gets gain before the limiter: voice +4 lowers the music and the effects by 4 instead', () => {
  const graph = audioMixGraph({ production: production({ mix: { voiceDb: 4, musicDb: -3, sfxDb: -6 } }), total: 30, loud, music: true, sounds: SOUNDS });
  assert.match(graph, /\[2:a\]aresample=48000,volume=-29dB,afade/, 'music -22 -3 -4');
  assert.equal((graph.match(/volume=-13dB,asplit/g) ?? []).length, 2, 'effects -3 -6 -4');
  assert.doesNotMatch(graph, /\[vo\]volume=/, 'no gain on the voice');
  assert.match(graph, /\[vo\]\[duck\]amix=inputs=2/);
});

test('a louder voice with no trims on the others: music and effects fall by the same amount', () => {
  const graph = audioMixGraph({ production: production({ mix: { voiceDb: 6 } }), total: 30, loud, music: true, sounds: SOUNDS });
  assert.match(graph, /\[2:a\]aresample=48000,volume=-28dB,afade/);
  assert.equal((graph.match(/volume=-9dB,asplit/g) ?? []).length, 2);
});

test('the lowered music and effects stay inside their ranges; voice only or no music or effects drops a positive voice trim', () => {
  const low = audioMixGraph({ production: production({ mix: { voiceDb: 6, musicDb: -24, sfxDb: -24 } }), total: 30, loud, music: true, sounds: SOUNDS });
  assert.match(low, /\[2:a\]aresample=48000,volume=-46dB,afade/, 'music trim stays -24 (not -30)');
  assert.equal((low.match(/volume=-27dB,asplit/g) ?? []).length, 2, 'effects trim stays -24');
  assert.equal(audioMixGraph({ production: production({ mix: { voiceDb: 6 } }), total: 30, loud, music: false, sounds: [] }), GOLDEN_VOICE);
  const fxOnly = audioMixGraph({ production: production({ mix: { voiceDb: 2 } }), total: 30, loud, music: false, sounds: SOUNDS });
  assert.doesNotMatch(fxOnly, /volume=2dB/);
  assert.equal((fxOnly.match(/volume=-5dB,asplit/g) ?? []).length, 2);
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

const NEEDS_FFMPEG = { skip: !ffmpegVersion() && 'FFmpeg not installed' };

// Renders the voice (300 Hz) + music (3 kHz) pair through the graph; returns its true peak and the two bands' loudness
// (the music alone through a high-pass, the voice alone through a low-pass). `voiceGain` is in dB on the 1/8 sine.
async function renderPair(dir, mix, out, voiceGain = 0) {
  const graph = audioMixGraph({ production: production({ mix, music: { volumeDb: -10 } }), total: 2, loud: 'volume=0dB', music: true, sounds: [] });
  await ffmpeg(['-y', '-i', 'v.wav', '-i', 'v.wav', '-i', 'm.wav', '-filter_complex', graph, '-map', '[a]', '-t', '2', out], { cwd: dir });
  const band = async (f) => { const tmp = path.join(dir, `b-${f}-${out}`); await ffmpeg(['-y', '-i', out, '-af', f, tmp], { cwd: dir }); return (await audioStats(tmp)).integratedLufs; };
  return { peak: (await audioStats(path.join(dir, out))).truePeakDbfs, music: await band('highpass=f=1500,highpass=f=1500'), voice: await band('lowpass=f=600,lowpass=f=600'), voiceGain };
}

async function makePair(dir, voiceDb) {
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=300:duration=2:sample_rate=48000', '-af', `volume=${voiceDb}dB`, '-ac', '1', 'v.wav'], { cwd: dir });
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=3000:duration=2:sample_rate=48000', '-af', 'volume=8dB', '-ac', '2', 'm.wav'], { cwd: dir });
}

test('ffmpeg runs the trimmed graph, and the voice-vs-music balance moves the expected way', NEEDS_FFMPEG, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mix-'));
  try {
    await makePair(dir, 0);
    const plain = await renderPair(dir, undefined, 'a.wav');
    const moved = await renderPair(dir, { voiceDb: -2, musicDb: -12 }, 'b.wav');
    assert.ok(plain.voice - moved.voice > 1.5, `voice fell ${plain.voice - moved.voice}`);
    assert.ok(plain.music - moved.music > 10, `music fell ${plain.music - moved.music}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ffmpeg: a loud voice at +6 stays under the limiter and still stands 6 dB further above the music', NEEDS_FFMPEG, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mix-'));
  try {
    await makePair(dir, 16); // a 300 Hz voice near full scale (0.79), -3 dB in the stereo fold, so +6 would pass the limiter
    const plain = await renderPair(dir, undefined, 'a.wav');
    const louder = await renderPair(dir, { voiceDb: 6 }, 'b.wav');
    const ceiling = 20 * Math.log10(0.79);
    assert.ok(louder.peak <= ceiling + 0.2, `true peak ${louder.peak} dBFS, ceiling ${ceiling.toFixed(2)}`);
    assert.ok(louder.peak < ceiling - 1, `the limiter is not squashing the voice: true peak ${louder.peak} dBFS, ceiling ${ceiling.toFixed(2)}`);
    const gap = (r) => r.voice - r.music;
    assert.ok(Math.abs(gap(louder) - gap(plain) - 6) < 1.2, `voice minus music moved ${(gap(louder) - gap(plain)).toFixed(2)} dB`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// P07 S10: the sound stem of a saved 3D shot is cut to its scene (`dur`), so a stem longer than its scene never plays into the next one.
// Only an entry that carries `dur` gets the cut: every other effect keeps its graph byte for byte (GOLDEN_FULL above).
test('an effect with a length (dur) is cut to it before it is delayed; effects without one keep their graph', () => {
  const stem = { input: 5, tag: 's0', delays: [2500], dur: 2 };
  const graph = audioMixGraph({ production: production(), total: 30, loud, music: true, sounds: [...SOUNDS, stem] });
  assert.ok(graph.includes(';[5:a]aresample=48000,volume=-3dB,asplit=1[s00];[s00]atrim=duration=2.000,adelay=delays=2500:all=1[s0d0]'), graph);
  assert.ok(graph.includes(';[3:a]aresample=48000,volume=-3dB,asplit=2[w0][w1];[w0]adelay=delays=880:all=1[wd0];[w1]adelay=delays=4880:all=1[wd1]'), 'the whoosh is as it was');
  assert.ok(graph.includes(';[4:a]aresample=48000,volume=-3dB,asplit=1[p0];[p0]adelay=delays=0:all=1[pd0]'), 'the pop is as it was');
  assert.equal(graph.split('atrim').length - 1, 1, 'one cut, for the one effect that has a length');
  assert.ok(graph.includes(';[pre][wd0][wd1][pd0][s0d0]amix=inputs=5:duration=first:normalize=0,'), 'and it is mixed once');
  for (const none of [undefined, null]) {
    assert.equal(audioMixGraph({ production: production(), total: 30, loud, music: true, sounds: [...SOUNDS, { ...stem, dur: none }] }).includes('atrim'), false, `dur ${none}`);
  }
});

test('the cut comes before the delay and before the effects fade, once per copy', () => {
  const faded = production({ sfx: { enabled: true, volumeDb: -3, fadeIn: 0.5, fadeOut: 0.5 } });
  const graph = audioMixGraph({ production: faded, total: 30, loud, music: false, sounds: [{ input: 2, tag: 's0', delays: [0, 9000], dur: 1.5 }] });
  assert.equal(graph.split('[s00]atrim=duration=1.500,adelay=delays=0:all=1').length - 1, 1);
  assert.equal(graph.split('[s01]atrim=duration=1.500,adelay=delays=9000:all=1').length - 1, 1);
  assert.ok(graph.indexOf('atrim') < graph.indexOf('adelay') && graph.indexOf('adelay') < graph.indexOf('afade'), 'trim, then delay, then the fade');
});

test('placeSounds carries dur only when the effect has one (the placed objects of every other effect are what they were)', () => {
  const placed = placeSounds([{ file: 'w.wav', lead: 0.12, times: [1], tag: 'w' }, { file: 's.wav', lead: 0, times: [2.5], tag: 's0', dur: 2 }], 3);
  assert.deepEqual(placed, [{ input: 3, tag: 'w', delays: [880] }, { input: 4, tag: 's0', delays: [2500], dur: 2 }]);
  assert.ok(!('dur' in placed[0]));
});

test('a take well under the working level is raised to it before the ducker; a cleaned or spoken one is left alone', () => {
  for (const lufs of [-14, -23, -26, Number.NaN, null]) assert.equal(voiceLift(lufs), 0, `${lufs} LUFS`);
  assert.equal(voiceLift(-34), 11);
  assert.equal(voiceLift(-70), 30, 'capped');
  const o = { production: production(), total: 2, loud: 'volume=0dB', music: true };
  assert.equal(audioMixGraph({ ...o, lift: 0 }), audioMixGraph(o), 'no lift: the graph as before');
  assert.ok(audioMixGraph({ ...o, lift: 11 }).startsWith(`[1:a]aresample=48000,${VOICE_STEREO},volume=11dB,asplit=2[vo][sc];`), 'before the ducking key');
});

test('a bed is matched to the reference loudness; a silent or unmeasured one is left as asked; the boost is bounded', () => {
  assert.equal(musicMatchDb(-14), 0);
  assert.equal(musicMatchDb(-14.4), 0, 'within half a dB of the reference: as today');
  assert.equal(musicMatchDb(-8), -6);
  assert.equal(musicMatchDb(-28), 14);
  assert.equal(musicMatchDb(-50), 20, 'bounded');
  for (const lufs of [-70, -60, Number.NaN, null, undefined]) {
    assert.equal(musicMatchDb(lufs), 0, `${lufs} LUFS`);
    assert.equal(musicGainDb(-6, { musicLufs: lufs, voiceLufs: -23 }), -6, `${lufs} LUFS: as today`);
  }
});

test('the bed is never louder than 6 dB under the voice; at and near the default nothing changes', () => {
  const on = (asked, voiceLufs = -23) => musicGainDb(asked, { musicLufs: -14, voiceLufs });
  assert.deepEqual([-22, -18, -16].map((db) => on(db)), [-22, -18, -16]);
  assert.deepEqual([-14, -6, 0].map((db) => on(db)), [-15, -15, -15]);
  assert.equal(on(0, -29), -21, 'a voice turned down takes the bed down with it');
  assert.equal(on(0, null), 0, 'no measured voice: nothing to stay under');
  const o = { production: production(), total: 2, loud: 'volume=0dB', music: true };
  assert.equal(audioMixGraph({ ...o, musicLufs: -14, voiceLufs: -23 }), audioMixGraph(o), 'the default graph is the same string');
  assert.match(audioMixGraph({ ...o, production: production({ mix: { voiceDb: -6, musicDb: 6 } }), musicLufs: -14, voiceLufs: -34, lift: 11 }), /volume=-21dB/, 'lift and voice trim both count');
});
