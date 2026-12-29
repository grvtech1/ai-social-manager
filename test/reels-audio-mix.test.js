// TDD: C3 port (3 Nov 2026) — original score + SFX from the reel project's audio/ folder, mixed into the
// reels.render job. Outside trick: AI-PopUp-work/reels/engine/audio_reel.py (it builds music.wav + sfx.wav).
// What is ported here: the MIXING (ducking + SFX placement + two-pass -14 LUFS master) as ffmpeg filters.
// What stays outside: generating the score/SFX (Python synth) — the job only reads the files it produced.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/reels-audio-mix.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { ffmpeg, ffmpegVersion, audioStats } from '../src/media/ffmpeg.js';
import { withJobContext } from '../src/core/job-context.js';
import { finalizeHfAudio } from '../src/media/hf-loudness.js';

const HAVE_FFMPEG = Boolean(ffmpegVersion());

// ---- helpers ---------------------------------------------------------------

function runInJob(fn) {
  const ctrl = new AbortController();
  let released = false;
  const scope = { signal: ctrl.signal, active: true, ownsLease: () => !released };
  const out = withJobContext(scope, fn);
  if (out && typeof out.then === 'function') return out.finally(() => { released = true; });
  released = true;
  return out;
}

const tmp = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `asm-c3-${tag}-`));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/** 64 bytes that start like a WAV (RIFF....WAVE): the mixer checks the header before ffmpeg ever sees a file. */
const WAV_STUB = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(52)]);

/** A project folder with placeholder files (the audio is irrelevant when ffmpeg is faked). */
function fakeProject({ sfx = true } = {}) {
  const dir = tmp('proj');
  fs.mkdirSync(path.join(dir, 'audio', 'sfx'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'vo.wav'), WAV_STUB);
  fs.writeFileSync(path.join(dir, 'audio', 'music.wav'), WAV_STUB);
  fs.writeFileSync(path.join(dir, 'audio', 'sfx', 'hit.wav'), WAV_STUB);
  fs.writeFileSync(path.join(dir, 'audio', 'sfx', 'whoosh.wav'), WAV_STUB);
  if (sfx) {
    fs.writeFileSync(path.join(dir, 'audio', 'sfx_events.json'), JSON.stringify({
      version: 1,
      events: [
        { file: 'audio/sfx/hit.wav', t: 1.5, db: -6 },
        { file: 'audio/sfx/whoosh.wav', t: 4.25, db: -14 },
      ],
    }));
  }
  return dir;
}

const LOUDNORM_JSON = `
[Parsed_loudnorm_0 @ 000001]
{
\t"input_i" : "-20.40",
\t"input_tp" : "-9.10",
\t"input_lra" : "6.20",
\t"input_thresh" : "-31.00",
\t"output_i" : "-14.5",
\t"output_tp" : "-1.2",
\t"output_lra" : "5.0",
\t"output_thresh" : "-24.8",
\t"normalization_type" : "dynamic",
\t"target_offset" : "0.50"
}
`;

/** A fake ffmpeg: records every call, writes the last argument (the output file), answers the measure pass. */
function fakeFfmpeg({ failOn = null } = {}) {
  const calls = [];
  const fn = async (args, opts) => {
    calls.push({ args: [...args], opts });
    if (failOn && failOn(args, calls.length)) {
      throw Object.assign(new Error(`ffmpeg exited with code 1 at ${args.at(-1)}`), { code: 'media_failed' });
    }
    const out = args.at(-1);
    if (typeof out === 'string' && out.endsWith('.wav')) fs.writeFileSync(out, Buffer.alloc(32));
    const measure = args.some((a) => String(a).includes('print_format=json'));
    return { stdout: '', stderr: measure ? LOUDNORM_JSON : '' };
  };
  fn.calls = calls;
  return fn;
}

const base = (projectDir, extra = {}) => ({
  projectDir,
  voiceFile: path.join(projectDir, 'assets', 'vo.wav'),
  durationS: 10,
  outWav: path.join(projectDir, 'out-mix.wav'),
  audioMix: { music: 'audio/music.wav', sfx: 'audio/sfx_events.json' },
  _durationOf: async () => 10,
  ...extra,
});

const mixGraph = (calls) => {
  const call = calls.find((c) => c.args.includes('-filter_complex'));
  return call.args[call.args.indexOf('-filter_complex') + 1];
};

// ---- OFF by default: byte-identical to today -------------------------------------------------

test('finalizeHfAudio: default call keeps EXACTLY the ffmpeg args it had before C3 (mono voice, pan -3.01 dB)', async () => {
  const calls = [];
  const _ffmpeg = async (args, opts) => { calls.push({ args, opts }); return { stdout: '', stderr: '' }; };
  const _audioStats = async () => ({ integratedLufs: -14.1 });
  const ctrl = new AbortController();
  const res = await finalizeHfAudio('raw.mp4', 'voice.wav', 'out.mp4', { signal: ctrl.signal, _ffmpeg, _audioStats });
  assert.deepEqual(res, { lufs: -14.1 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, [
    '-y', '-i', 'raw.mp4', '-i', 'voice.wav',
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy',
    '-af', 'pan=stereo|c0=0.70795*c0|c1=0.70795*c0,aresample=48000,apad',
    '-shortest',
    '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart',
    'out.mp4',
  ]);
  assert.deepEqual(calls[0].opts, { signal: ctrl.signal, timeoutMs: 5 * 60_000 });
});

test('finalizeHfAudio: default LUFS target stays -14 +/-0.5 (-13.4 still rejected)', async () => {
  const _ffmpeg = async () => ({ stdout: '', stderr: '' });
  await assert.rejects(
    () => finalizeHfAudio('r.mp4', 'v.wav', 'o.mp4', { _ffmpeg, _audioStats: async () => ({ integratedLufs: -13.4 }) }),
    (e) => e.code === 'hf_loudness',
  );
});

test('finalizeHfAudio: premixed stereo mix is NOT panned again and its target passes through', async () => {
  const calls = [];
  const _ffmpeg = async (args) => { calls.push(args); return { stdout: '', stderr: '' }; };
  const res = await finalizeHfAudio('raw.mp4', 'mix.wav', 'out.mp4', {
    premixed: true, targetLufs: -16, _ffmpeg, _audioStats: async () => ({ integratedLufs: -16.2 }),
  });
  assert.equal(res.lufs, -16.2);
  const af = calls[0][calls[0].indexOf('-af') + 1];
  assert.equal(af, 'aresample=48000,apad');
  assert.ok(!af.includes('pan='), 'a stereo mix must not be panned from its left channel');
  // target honoured: -14.0 would now be out of tolerance
  await assert.rejects(
    () => finalizeHfAudio('raw.mp4', 'mix.wav', 'out.mp4', { premixed: true, targetLufs: -16, _ffmpeg, _audioStats: async () => ({ integratedLufs: -14 }) }),
    (e) => e.code === 'hf_loudness' && /-16/.test(e.message),
  );
});

// ---- mixReelAudio with a fake ffmpeg -----------------------------------------------------------------

test('mixReelAudio: ON with valid files — ducking, SFX delays at the right ms, stereo -14 LUFS two-pass', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const _ffmpeg = fakeFfmpeg();
    const res = await mixReelAudio({ ...base(dir), _ffmpeg });
    assert.equal(_ffmpeg.calls.length, 3, 'mix + loudnorm measure + loudnorm apply');
    const g = mixGraph(_ffmpeg.calls);
    // inputs: voice, music, 2 sfx
    const inputs = _ffmpeg.calls[0].args.flatMap((a, i, arr) => (arr[i - 1] === '-i' ? [a] : []));
    assert.deepEqual(inputs.map((p) => path.basename(p)), ['vo.wav', 'music.wav', 'hit.wav', 'whoosh.wav']);
    // ducking: music is compressed by the voice (sidechain)
    assert.match(g, /sidechaincompress=/);
    // SFX at 1.5 s and 4.25 s => 1500 ms and 4250 ms
    assert.match(g, /adelay=1500\|1500/);
    assert.match(g, /adelay=4250\|4250/);
    assert.match(g, /volume=-6dB/);
    assert.match(g, /volume=-14dB/);
    assert.match(g, /amix=inputs=4:duration=longest:normalize=0/);
    // length is the video's, not the longest stem
    assert.match(g, /atrim=end=10/);
    // pass 2 and 3: loudnorm to -14 LUFS, true peak below -1, measured values fed back (two-pass, linear)
    const measure = _ffmpeg.calls[1].args.join(' ');
    assert.match(measure, /loudnorm=I=-14:TP=-1\.5:LRA=11:print_format=json/);
    const apply = _ffmpeg.calls[2].args.join(' ');
    assert.match(apply, /loudnorm=I=-14:TP=-1\.5:LRA=11:measured_I=-20\.4:measured_TP=-9.1:measured_LRA=6\.2:measured_thresh=-31:offset=0\.5:linear=true/);
    assert.match(apply, /-ac 2/);
    assert.match(apply, /-ar 48000/);
    assert.match(apply, /pcm_s16le/);
    assert.ok(fs.existsSync(res.outWav));
    assert.equal(res.targetLufs, -14);
    assert.equal(res.sfxCount, 2);
    // the float intermediate is gone
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('raw')), []);
  } finally { rm(dir); }
});

test('mixReelAudio: his voice is never sped up, re-pitched or stretched', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const _ffmpeg = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), _ffmpeg });
    const all = _ffmpeg.calls.map((c) => c.args.join(' ')).join('\n');
    assert.doesNotMatch(all, /atempo|asetrate|rubberband|areverse|aresample=[^,\s]*:.*resampler|apitch/i);
    // the voice goes through only pan + aresample(48k) + apad (+ a copy for the ducker)
    const g = mixGraph(_ffmpeg.calls);
    const voiceChain = g.split(';').find((s) => s.startsWith('[0:a]'));
    assert.doesNotMatch(voiceChain, /atempo|asetrate|volume|equalizer|highpass|lowpass/);
  } finally { rm(dir); }
});

test('mixReelAudio: music only (no SFX json) and SFX only (no music) both work', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const a = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav' }, _ffmpeg: a });
    assert.match(mixGraph(a.calls), /amix=inputs=2:/);
    assert.doesNotMatch(mixGraph(a.calls), /adelay/);
    const b = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), audioMix: { sfx: 'audio/sfx_events.json' }, _ffmpeg: b });
    assert.doesNotMatch(mixGraph(b.calls), /sidechaincompress/);
    assert.match(mixGraph(b.calls), /amix=inputs=3:/);
  } finally { rm(dir); }
});

test('mixReelAudio: duckDb 0 switches the ducker off; duckDb changes the threshold; musicDb is applied', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const off = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav', duckDb: 0 }, _ffmpeg: off });
    assert.doesNotMatch(mixGraph(off.calls), /sidechaincompress/);
    const d9 = fakeFfmpeg(); const d15 = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav' }, _ffmpeg: d9 });
    await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav', duckDb: 15, musicDb: -3 }, _ffmpeg: d15 });
    const thr = (g) => Number(g.match(/sidechaincompress=threshold=([\d.]+)/)[1]);
    assert.ok(thr(mixGraph(d15.calls)) < thr(mixGraph(d9.calls)), 'deeper duck => lower threshold');
    assert.match(mixGraph(d15.calls), /volume=-3dB/);
  } finally { rm(dir); }
});

test('mixReelAudio: loudness target passes through (custom target, and out-of-range target is refused)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg();
    const res = await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav', targetLufs: -16 }, _ffmpeg: f });
    assert.equal(res.targetLufs, -16);
    assert.match(f.calls[1].args.join(' '), /loudnorm=I=-16:TP=-1\.5/);
    for (const bad of [-5, -40, 'loud', NaN]) {
      await assert.rejects(
        () => mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav', targetLufs: bad }, _ffmpeg: fakeFfmpeg() }),
        (e) => e.code === 'reels_audio_input',
      );
    }
  } finally { rm(dir); }
});

test('mixReelAudio: linear loudnorm is replaced by dynamic mode when the peak cannot take the gain', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    // measured -24 LUFS but already peaking at -2 dBTP: +10 dB of gain would clip, so linear cannot reach -14
    const _ffmpeg = fakeFfmpeg();
    const orig = _ffmpeg;
    const wrapped = async (args, opts) => {
      const r = await orig(args, opts);
      if (args.some((a) => String(a).includes('print_format=json'))) {
        return { ...r, stderr: LOUDNORM_JSON.replace('-20.40', '-24.00').replace('-9.10', '-2.00') };
      }
      return r;
    };
    wrapped.calls = orig.calls;
    await mixReelAudio({ ...base(dir), _ffmpeg: wrapped });
    assert.match(orig.calls[2].args.join(' '), /linear=false/);
  } finally { rm(dir); }
});

// ---- path / input validation ---------------------------------------------------------------------

const BAD_PATHS = [
  ['absolute windows path', 'C:\\Windows\\System32\\evil.wav'],
  ['absolute posix path', '/etc/passwd.wav'],
  ['parent escape', '../outside.wav'],
  ['nested parent escape', 'audio/../../outside.wav'],
  ['UNC', '\\\\server\\share\\x.wav'],
  ['double-slash UNC', '//server/share/x.wav'],
  ['url', 'https://example.com/x.wav'],
  ['NUL byte', 'audio/music.wav\0.txt'],
  ['wrong extension', 'audio/music.mp3'],
  ['empty', ''],
  ['not a string', 42],
];

for (const [name, bad] of BAD_PATHS) {
  test(`mixReelAudio: rejects music path (${name}) with reels_audio_input and no path leak`, async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const dir = fakeProject();
    try {
      const f = fakeFfmpeg();
      await assert.rejects(
        () => mixReelAudio({ ...base(dir), audioMix: { music: bad }, _ffmpeg: f }),
        (e) => {
          assert.equal(e.code, 'reels_audio_input');
          assert.ok(!e.message.includes(dir), 'project dir must not leak');
          assert.doesNotMatch(e.message, /[A-Za-z]:[\\/]|\\\\/);
          return true;
        },
      );
      assert.equal(f.calls.length, 0, 'ffmpeg must not run for a rejected input');
    } finally { rm(dir); }
  });
}

test('mixReelAudio: missing file, directory, and symlink-style escape (realpath outside project) are rejected', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), audioMix: { music: 'audio/none.wav' }, _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input' && !e.message.includes(dir),
    );
    fs.mkdirSync(path.join(dir, 'audio', 'dir.wav'));
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), audioMix: { music: 'audio/dir.wav' }, _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input',
    );
    // a path that looks local but whose real location is elsewhere (junction/symlink)
    const elsewhere = path.join(os.tmpdir(), 'asm-c3-elsewhere', 'music.wav');
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav' }, _realpath: () => elsewhere, _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input' && !e.message.includes('elsewhere'),
    );
  } finally { rm(dir); }
});

test('mixReelAudio: rejects a voice file outside the project and an empty audioMix', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  const other = tmp('other');
  try {
    fs.writeFileSync(path.join(other, 'vo.wav'), Buffer.alloc(8));
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), voiceFile: path.join(other, 'vo.wav'), _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input' && !e.message.includes(other),
    );
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), audioMix: {}, _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input',
    );
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), audioMix: 'audio/music.wav', _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input',
    );
  } finally { rm(dir); rm(other); }
});

// ---- SFX events json ------------------------------------------------------------------------------

function withEvents(dir, json) {
  fs.writeFileSync(path.join(dir, 'audio', 'sfx_events.json'), typeof json === 'string' ? json : JSON.stringify(json));
}

test('mixReelAudio: SFX event after the end of the video (t > duration) is rejected, negative t too', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    for (const t of [10.5, 99, -0.2, Infinity, 'soon']) {
      withEvents(dir, { version: 1, events: [{ file: 'audio/sfx/hit.wav', t, db: -6 }] });
      const f = fakeFfmpeg();
      await assert.rejects(
        () => mixReelAudio({ ...base(dir), _ffmpeg: f }),
        (e) => e.code === 'reels_audio_input' && /event 0/.test(e.message),
        `t=${t}`,
      );
      assert.equal(f.calls.length, 0);
    }
  } finally { rm(dir); }
});

test('mixReelAudio: an SFX that starts inside the video but rings past the end is cut at the end (not rejected)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    withEvents(dir, { version: 1, events: [{ file: 'audio/sfx/hit.wav', t: 9.9, db: 0 }] });
    const f = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), _ffmpeg: f });
    assert.match(mixGraph(f.calls), /adelay=9900\|9900/);
    assert.match(mixGraph(f.calls), /atrim=end=10/);
  } finally { rm(dir); }
});

test('mixReelAudio: SFX json problems — bad JSON, wrong shape, too many events, bad dB, escaping sample, too large', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const ev = (o = {}) => ({ file: 'audio/sfx/hit.wav', t: 1, db: -6, ...o });
    const cases = [
      ['bad json', '{ not json SECRET-IN-FILE'],
      ['not object', '[1,2]'],
      ['no events array', { version: 1 }],
      ['event not object', { version: 1, events: [5] }],
      ['too many events', { version: 1, events: Array.from({ length: 65 }, () => ev()) }],
      ['db too loud', { version: 1, events: [ev({ db: 20 })] }],
      ['db too quiet', { version: 1, events: [ev({ db: -90 })] }],
      ['db not a number', { version: 1, events: [ev({ db: 'x' })] }],
      ['escaping sample', { version: 1, events: [ev({ file: '../../secret.wav' })] }],
      ['absolute sample', { version: 1, events: [ev({ file: 'C:\\Users\\someone\\x.wav' })] }],
      ['missing sample', { version: 1, events: [ev({ file: 'audio/sfx/nope.wav' })] }],
      ['wrong version', { version: 7, events: [ev()] }],
    ];
    for (const [name, json] of cases) {
      withEvents(dir, json);
      const f = fakeFfmpeg();
      await assert.rejects(
        () => mixReelAudio({ ...base(dir), _ffmpeg: f }),
        (e) => {
          assert.equal(e.code, 'reels_audio_input', name);
          assert.ok(!e.message.includes('SECRET-IN-FILE'), 'file content must not be echoed');
          assert.ok(!e.message.includes(dir), name);
          return true;
        },
        name,
      );
      assert.equal(f.calls.length, 0, name);
    }
    withEvents(dir, { version: 1, events: [ev()] });
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), limits: { maxJsonBytes: 10 }, _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input' && /too large/i.test(e.message),
    );
  } finally { rm(dir); }
});

test('mixReelAudio: size and duration caps (wav bytes, video seconds)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), limits: { maxWavBytes: 32 }, _ffmpeg: fakeFfmpeg() }),
      (e) => e.code === 'reels_audio_input' && /too large/i.test(e.message),
    );
    for (const d of [0, -3, 901, NaN]) {
      await assert.rejects(
        () => mixReelAudio({ ...base(dir), durationS: d, _durationOf: async () => d, _ffmpeg: fakeFfmpeg() }),
        (e) => e.code === 'reels_audio_input',
        `durationS=${d}`,
      );
    }
  } finally { rm(dir); }
});

// ---- P07 S11a (C4R): an sfx-events.json made from a receipt ----------------------------------------------------------------
// The engine's render_events (audio_receipt.py) writes the v1 file beside its sound files: { version: 1, events: [{ file: 'sfx_<id>.wav', t, db }] }, with `t` in
// seconds from the start of the shot and `db` the level the sound has in the stem. The file names are the ones of the folder it wrote to, so the project folder
// is its out_dir. Below: a tiny synthetic copy of a real 5 s run (four sounds), and what the engine's range export gives for two windows [f0, f1) of it
// (a sound is in a window when it meets it; its local time is the shot time minus f0/30; `start` is the sample the engine placed it at inside the window).
const SHOT_EVENTS = Object.freeze([
  { file: 'sfx_guide.wav', t: 1.4, db: -16 }, { file: 'sfx_seat.wav', t: 2.5, db: -10 },
  { file: 'sfx_latch.wav', t: 2.7, db: -12 }, { file: 'sfx_evB.wav', t: 3.63, db: -12 },
]);
const WINDOWS = Object.freeze([
  { frames: [60, 90], durationS: 1, rows: [['sfx_seat.wav', 0.5, -10, 24000], ['sfx_latch.wav', 0.7, -12, 33600]] },
  { frames: [30, 120], durationS: 3, rows: [['sfx_guide.wav', 0.4, -16, 19200], ['sfx_seat.wav', 1.5, -10, 72000], ['sfx_latch.wav', 1.7, -12, 81600], ['sfx_evB.wav', 2.63, -12, 126240]] },
]);

/** A project folder that is the engine's out_dir: the events file and the sound files side by side. */
function receiptProject(events) {
  const dir = fakeProject({ sfx: false });
  for (const file of new Set(events.map((e) => e.file))) fs.writeFileSync(path.join(dir, file), WAV_STUB);
  fs.writeFileSync(path.join(dir, 'sfx-events.json'), `${JSON.stringify({ version: 1, events }, null, 2)}\n`);
  return dir;
}
const receiptMix = (dir, durationS) => base(dir, { durationS, _durationOf: async () => durationS, audioMix: { sfx: 'sfx-events.json' } });
/** The level and the delay (ms) the mix graph gives each sound, in event order. */
const placedBy = (calls) => [...mixGraph(calls).matchAll(/volume=(-?[\d.]+)dB,adelay=(\d+)\|\d+/g)].map(([, db, ms]) => ({ db: Number(db), ms: Number(ms) }));

test('receipt events: an sfx-events.json as the engine writes it from a receipt loads: one input per sound, each at its own ms and level', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = receiptProject(SHOT_EVENTS);
  try {
    const f = fakeFfmpeg();
    const res = await mixReelAudio({ ...receiptMix(dir, 5), _ffmpeg: f });
    assert.equal(res.sfxCount, 4);
    const inputs = f.calls[0].args.flatMap((a, i, arr) => (arr[i - 1] === '-i' ? [a] : []));
    assert.deepEqual(inputs.map((p) => path.basename(p)), ['vo.wav', 'sfx_guide.wav', 'sfx_seat.wav', 'sfx_latch.wav', 'sfx_evB.wav']);
    assert.deepEqual(placedBy(f.calls), [{ db: -16, ms: 1400 }, { db: -10, ms: 2500 }, { db: -12, ms: 2700 }, { db: -12, ms: 3630 }]);
    assert.match(mixGraph(f.calls), /amix=inputs=5:duration=longest:normalize=0/, 'the voice and the four sounds');
    assert.match(mixGraph(f.calls), /atrim=end=5/);
  } finally { rm(dir); }
});

test('receipt events: two sounds 50 ms apart (a pinned pair that overlap), and two at the same instant, all load: the reader merges and drops nothing', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const pair = (second) => [{ file: 'sfx_seat.wav', t: 2.5, db: -10 }, { file: 'sfx_latch.wav', t: second, db: -12 }];
  for (const [name, events, delays] of [['50 ms apart', pair(2.55), [2500, 2550]], ['at the same instant', pair(2.5), [2500, 2500]]]) {
    const dir = receiptProject(events);
    try {
      const f = fakeFfmpeg();
      const res = await mixReelAudio({ ...receiptMix(dir, 5), _ffmpeg: f });
      assert.equal(res.sfxCount, 2, name);
      assert.deepEqual(placedBy(f.calls).map((p) => p.ms), delays, name);
      assert.match(mixGraph(f.calls), /amix=inputs=3:/, `${name}: the voice and both sounds`);
    } finally { rm(dir); }
  }
});

test('receipt events: a range cut (a clip trimmed to a window that does not start at 0) keeps its sounds at the window\'s own times: the offset is applied once', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  for (const { frames, durationS, rows } of WINDOWS) {
    const dir = receiptProject(rows.map(([file, t, db]) => ({ file, t, db })));
    try {
      const f = fakeFfmpeg();
      const res = await mixReelAudio({ ...receiptMix(dir, durationS), _ffmpeg: f });
      const name = `window ${frames}`;
      assert.equal(res.sfxCount, rows.length, name);
      const got = placedBy(f.calls);
      assert.deepEqual(got.map((p) => p.ms * 48), rows.map((r) => r[3]), `${name}: every sound starts at the sample the engine placed it at inside the window`);
      assert.deepEqual(got.map((p) => p.db), rows.map((r) => r[2]), name);
      assert.match(mixGraph(f.calls), new RegExp(`atrim=end=${durationS},asetpts`), `${name}: the mix is as long as the window`);
    } finally { rm(dir); }
  }
});

test('receipt events: a sound that began before the window has a negative local time in the engine\'s range export; the reader refuses the whole file, so a range file must leave it out', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  // the engine's range export of frames [78, 100) of the same shot: the seat (onset at frame 75) rings on into the window: local tS -0.1, clipped 'head', 4800 samples cut
  const dir = receiptProject([{ file: 'sfx_seat.wav', t: -0.1, db: -10 }, { file: 'sfx_latch.wav', t: 0.1, db: -12 }]);
  try {
    const f = fakeFfmpeg();
    await assert.rejects(
      () => mixReelAudio({ ...receiptMix(dir, 22 / 30), _ffmpeg: f }),
      (e) => e.code === 'reels_audio_input' && /sfx event 0: time must be between 0 and the video length/.test(e.message) && !e.message.includes(dir),
    );
    assert.equal(f.calls.length, 0, 'nothing is mixed from a file that is refused');
  } finally { rm(dir); }
});

test('receipt events (T8): the reader puts a sound within 24 samples (half a millisecond) of its frame, far inside the 1,600-sample limit; the contact at frame 90 lands on sample 144000', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const frames = Array.from({ length: 61 }, (_, frame) => frame);
  const dir = receiptProject(frames.map((frame) => ({ file: 'sfx_seat.wav', t: frame / 30, db: -10 })));
  const contact = receiptProject([{ file: 'sfx_seat.wav', t: 90 / 30, db: -10 }]);
  try {
    const f = fakeFfmpeg();
    await mixReelAudio({ ...receiptMix(dir, 3), _ffmpeg: f });
    const got = placedBy(f.calls);
    assert.equal(got.length, 61);
    got.forEach(({ ms }, frame) => assert.ok(Math.abs(ms * 48 - frame * 1600) <= 24, `frame ${frame}: ${ms} ms is sample ${ms * 48}, wanted ${frame * 1600}`));
    const g = fakeFfmpeg();
    await mixReelAudio({ ...receiptMix(contact, 6), _ffmpeg: g });
    assert.deepEqual(placedBy(g.calls).map((p) => p.ms * 48), [144000]);
  } finally { rm(dir); rm(contact); }
});

// ---- errors, abort, no mutation -----------------------------------------------------------------------

test('mixReelAudio: an ffmpeg failure becomes reels_audio_mix_failed with absolute paths stripped; partial files are removed', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg({ failOn: (_a, n) => n === 2 });
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), _ffmpeg: f }),
      (e) => {
        assert.equal(e.code, 'reels_audio_mix_failed');
        assert.ok(!e.message.includes(dir));
        assert.doesNotMatch(e.message, /[A-Za-z]:[\\/]/);
        return true;
      },
    );
    assert.deepEqual(fs.readdirSync(dir).filter((x) => x.includes('raw') || x === 'out-mix.wav'), []);
  } finally { rm(dir); }
});

test('mixReelAudio: silent mix (loudnorm reports -inf) is refused', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg();
    const wrapped = async (args, opts) => {
      const r = await f(args, opts);
      return args.some((a) => String(a).includes('print_format=json'))
        ? { ...r, stderr: LOUDNORM_JSON.replace('"-20.40"', '"-inf"') } : r;
    };
    await assert.rejects(() => mixReelAudio({ ...base(dir), _ffmpeg: wrapped }), (e) => e.code === 'reels_audio_mix_failed');
  } finally { rm(dir); }
});

test('mixReelAudio: abort signal reaches every ffmpeg call and an abort is re-thrown as-is', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const ctrl = new AbortController();
    const f = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), signal: ctrl.signal, _ffmpeg: f });
    assert.ok(f.calls.every((c) => c.opts.signal === ctrl.signal));
    const reason = Object.assign(new Error('cancelled'), { code: 'job_timeout' });
    const g = fakeFfmpeg({ failOn: () => { ctrl.abort(reason); return true; } });
    await assert.rejects(() => mixReelAudio({ ...base(dir), signal: ctrl.signal, _ffmpeg: g }), (e) => e === reason);
  } finally { rm(dir); }
});

test('mixReelAudio: does not mutate the audioMix it is given (frozen input is fine)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const audioMix = Object.freeze({ music: 'audio/music.wav', sfx: 'audio/sfx_events.json', duckDb: 9 });
    const before = JSON.stringify(audioMix);
    await mixReelAudio({ ...base(dir), audioMix, _ffmpeg: fakeFfmpeg() });
    assert.equal(JSON.stringify(audioMix), before);
  } finally { rm(dir); }
});

test('mixReelAudio: duration is read from the video when durationS is not given', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg();
    const { durationS: _drop, ...rest } = base(dir);
    const res = await mixReelAudio({ ...rest, videoFile: path.join(dir, 'raw.mp4'), _durationOf: async () => 12.5, _ffmpeg: f });
    assert.equal(res.durationS, 12.5);
    assert.match(mixGraph(f.calls), /atrim=end=12\.5/);
  } finally { rm(dir); }
});

// ---- job wiring: reelsRenderJob ---------------------------------------------------------------------------

async function monoWav(file, durationS = 3) {
  await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:d=${durationS}`,
    '-af', 'loudnorm=I=-14:TP=-1:LRA=11', '-ac', '1', '-c:a', 'pcm_s16le', file], { timeoutMs: 20_000 }));
}

async function renderer(projectDir) {
  const outDir = path.join(projectDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'render.mp4');
  await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x568:r=30:d=3',
    '-i', path.join(projectDir, 'assets', 'vo.wav'), '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-shortest', outFile], { timeoutMs: 30_000 }));
  return { outFile };
}

async function jobFixture() {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['youtube', 'instagram'] } });
  const dir = tmp('job');
  const projectDir = path.join(dir, 'proj');
  fs.mkdirSync(path.join(projectDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'audio'), { recursive: true });
  const voice = path.join(projectDir, 'assets', 'vo.wav');
  await monoWav(voice);
  // a quiet 220 Hz score and a short click for the SFX events
  await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:d=3.5',
    '-af', 'volume=-18dB', '-ac', '2', '-c:a', 'pcm_s16le', path.join(projectDir, 'audio', 'music.wav')], { timeoutMs: 20_000 }));
  await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=1800:sample_rate=44100:d=0.2',
    '-ac', '1', '-c:a', 'pcm_s16le', path.join(projectDir, 'audio', 'click.wav')], { timeoutMs: 20_000 }));
  fs.writeFileSync(path.join(projectDir, 'audio', 'sfx_events.json'),
    JSON.stringify({ version: 1, events: [{ file: 'audio/click.wav', t: 1.0, db: -10 }] }));
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const specFile = path.join(dir, 'spec.json');
  fs.writeFileSync(specFile, JSON.stringify({ package: pkg, ttsProvider: 'indicf5-clone', assets: [], coverAt: 0.5, note: 'c3', how: 'c3', costUsd: 0 }));
  return { db, settings, dir, projectDir, voice, specFile };
}

const jobArgs = (fx, extra = {}) => ({
  db: fx.db, settings: fx.settings, projectDir: fx.projectDir, voiceFile: fx.voice, specFile: fx.specFile,
  renderer, log: () => {}, signal: new AbortController().signal,
  _validatePaths: (d, v, s) => ({ projectDir: d, voiceFile: v, specFile: s }),
  _snapshotProject: (src) => src,
  ...extra,
});

test('reelsRenderJob: audioMix absent => no mix step, finalize called exactly as before',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const fx = await jobFixture();
    try {
      const seen = [];
      let mixCalls = 0;
      const _finalize = async (raw, audio, out, opts) => { seen.push({ raw, audio, out, opts }); return finalizeHfAudio(raw, audio, out, opts); };
      const _mixAudio = async () => { mixCalls += 1; throw new Error('must not run'); };
      const result = await runInJob(() => reelsRenderJob(jobArgs(fx, { _finalize, _mixAudio })));
      assert.ok(result.renderId);
      assert.equal(mixCalls, 0);
      assert.equal(seen.length, 1);
      assert.equal(seen[0].audio, fx.voice, 'the original voice file is finalized');
      assert.deepEqual(Object.keys(seen[0].opts).sort(), ['signal'], 'no extra finalize options when the mix is off');
    } finally { rm(fx.dir); }
  });

test('reelsRenderJob: audioMix null / undefined behave the same (off)',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const fx = await jobFixture();
    try {
      let mixCalls = 0;
      const _mixAudio = async () => { mixCalls += 1; };
      await runInJob(() => reelsRenderJob(jobArgs(fx, { audioMix: null, _mixAudio })));
      assert.equal(mixCalls, 0);
    } finally { rm(fx.dir); }
  });

test('reelsRenderJob: audioMix on => mixed stereo wav is finalized with premixed + the -14 target; job files a -14 LUFS render',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const fx = await jobFixture();
    try {
      const seen = [];
      let mixArgs = null;
      const _finalize = async (raw, audio, out, opts) => { seen.push({ audio, opts }); return finalizeHfAudio(raw, audio, out, opts); };
      const _mixAudio = async (a) => { mixArgs = a; return mixReelAudio(a); };
      const audioMix = { music: 'audio/music.wav', sfx: 'audio/sfx_events.json' };
      // a score loud enough to be held under the voice, so the job has something to say
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:d=3.5', '-af', 'volume=12dB', '-ac', '2', '-c:a', 'pcm_s16le', path.join(fx.projectDir, 'audio', 'music.wav')], { timeoutMs: 20_000 }));
      const logs = [];
      const result = await runInJob(() => reelsRenderJob(jobArgs(fx, { audioMix, _finalize, _mixAudio, log: (message) => logs.push(String(message)) })));
      assert.equal(logs.filter((line) => /music held \d+(\.\d)? dB under the level set/.test(line)).length, 1, 'one render log line');
      assert.equal(seen.length, 1);
      assert.notEqual(seen[0].audio, fx.voice, 'the mix, not the bare voice, is finalized');
      assert.equal(seen[0].opts.premixed, true);
      assert.equal(seen[0].opts.targetLufs, -14);
      assert.equal(mixArgs.projectDir, fx.projectDir, 'inputs are read from the snapshot dir');
      assert.equal(mixArgs.voiceFile, fx.voice);
      assert.ok(mixArgs.videoFile.endsWith('render.mp4'));
      // the render was filed and its audio really is at -14 +/-0.5 and stereo
      const render = db_get(fx.db, result.renderId);
      const st = await runInJob(() => audioStats(render.video_path));
      assert.ok(Math.abs(st.integratedLufs + 14) <= 0.5, `LUFS ${st.integratedLufs}`);
      assert.ok(st.truePeakDbfs <= -1, `TP ${st.truePeakDbfs}`);
      // temp mix file does not travel into the media folder
      assert.deepEqual(fs.readdirSync(path.dirname(render.video_path)).filter((f) => f.endsWith('.wav')), []);
    } finally { rm(fx.dir); }
  });

function db_get(db, id) { return db.get('SELECT * FROM renders WHERE id = ?', id); }

test('reelsRenderJob: an invalid audioMix path fails the job (nothing filed) with no path in the message',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { reelsRenderJob } = await import('../src/jobs/reels-render.js');
    const fx = await jobFixture();
    try {
      await assert.rejects(
        () => runInJob(() => reelsRenderJob(jobArgs(fx, { audioMix: { music: '../../evil.wav' } }))),
        (e) => e.code === 'reels_audio_input' && !e.message.includes(fx.dir),
      );
      assert.equal(fx.db.all('SELECT id FROM renders').length, 0);
    } finally { rm(fx.dir); }
  });

// ---- REAL ffmpeg: level, ducking depth, SFX placement -----------------------------------------------------

async function db_meanVolume(file, filter) {
  const { stderr } = await runInJob(() => ffmpeg(['-i', file, '-af', `${filter},volumedetect`, '-f', 'null', '-'], { timeoutMs: 30_000 }));
  return Number(stderr.match(/mean_volume:\s*(-?[\d.]+) dB/)[1]);
}

test('mixReelAudio (real ffmpeg): -14 LUFS, true peak <= -1, stereo, right length, voice untouched in time',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const fx = await jobFixture();
    try {
      const outWav = path.join(fx.dir, 'mix.wav');
      const res = await runInJob(() => mixReelAudio({
        projectDir: fx.projectDir, voiceFile: fx.voice, durationS: 3.5, outWav,
        audioMix: { music: 'audio/music.wav', sfx: 'audio/sfx_events.json' },
      }));
      assert.equal(res.outWav, outWav);
      const st = await runInJob(() => audioStats(outWav));
      assert.ok(Math.abs(st.integratedLufs + 14) <= 0.5, `LUFS ${st.integratedLufs}`);
      assert.ok(st.truePeakDbfs <= -1, `TP ${st.truePeakDbfs}`);
      const { probe } = await import('../src/media/ffmpeg.js');
      const p = await probe(outWav);
      assert.equal(p.streams[0].channels, 2);
      assert.equal(Number(p.streams[0].sample_rate), 48000);
      assert.ok(Math.abs(Number(p.format.duration) - 3.5) < 0.05, `duration ${p.format.duration}`);
    } finally { rm(fx.dir); }
  });

test('mixReelAudio (real ffmpeg): music sits ~9 dB lower while the voice speaks, whatever the voice level',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const dir = tmp('duck');
    try {
      fs.mkdirSync(path.join(dir, 'audio'));
      // a 1 kHz "voice" for 0-4 s then silence to 8 s; a steady 200 Hz "music" for 8 s
      const music = path.join(dir, 'audio', 'music.wav');
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000:d=8', '-ac', '2', '-c:a', 'pcm_s16le', music], { timeoutMs: 20_000 }));
      const depths = [];
      for (const voiceDb of [13, -7]) {
        const voice = path.join(dir, `vo${voiceDb + 20}.wav`);
        await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', `sine=frequency=1000:sample_rate=48000:d=4,volume=${voiceDb}dB,apad=whole_dur=8`,
          '-ac', '1', '-c:a', 'pcm_s16le', voice], { timeoutMs: 20_000 }));
        const out = path.join(dir, `mix${voiceDb + 20}.wav`);
        await runInJob(() => mixReelAudio({ projectDir: dir, voiceFile: voice, durationS: 8, outWav: out, audioMix: { music: 'audio/music.wav' } }));
        const band = 'bandpass=f=200:width_type=h:w=60';
        const speaking = await db_meanVolume(out, `atrim=1:3,${band}`);
        const quiet = await db_meanVolume(out, `atrim=5.5:7.5,${band}`);
        depths.push(quiet - speaking);
      }
      for (const d of depths) assert.ok(d > 7 && d < 11, `duck depth ${d.toFixed(2)} dB (want ~9); all: ${depths.map((x) => x.toFixed(2))}`);
    } finally { rm(dir); }
  });

test('mixReelAudio (real ffmpeg): a loud score stays 6 dB under the voice at any musicDb or duckDb; a quiet one is left as given',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const dir = tmp('cap');
    try {
      fs.mkdirSync(path.join(dir, 'audio'));
      const tone = (file, hz, db, extra = '') => runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', `aevalsrc='${10 ** (db / 20)}*sin(2*PI*${hz}*t)${extra}':s=48000:d=8`, '-c:a', 'pcm_s16le', file], { timeoutMs: 20_000 }));
      const voice = path.join(dir, 'vo.wav');
      await tone(voice, 1000, -16, '*lt(t,4)');
      await tone(path.join(dir, 'audio', 'loud.wav'), 1500, -6);
      await tone(path.join(dir, 'audio', 'quiet.wav'), 1500, -30);
      const mix = async (audioMix, voiceFile = voice) => {
        const outWav = path.join(dir, 'mix.wav');
        const res = await runInJob(() => mixReelAudio({ projectDir: dir, voiceFile, durationS: 8, outWav, audioMix }));
        const level = (hz) => db_meanVolume(outWav, `atrim=1:3,bandpass=f=${hz}:width_type=h:w=60,bandpass=f=${hz}:width_type=h:w=60`);
        return { musicDb: res.plan.musicDb, heldDb: res.plan.heldDb, over: (await level(1000)) - (await level(1500)) };
      };
      for (const extra of [{}, { musicDb: 6 }, { musicDb: 6, duckDb: 0 }, { musicDb: 6, duckDb: 24 }]) {
        const r = await mix({ music: 'audio/loud.wav', ...extra });
        assert.ok(r.over >= 5.5, `${JSON.stringify(extra)}: voice over music ${r.over.toFixed(1)} dB`);
      }
      const quiet = await mix({ music: 'audio/quiet.wav' });
      assert.equal(quiet.musicDb, 0, 'a quiet score at the default is as given');
      assert.equal(quiet.heldDb, undefined);
      const held = await mix({ music: 'audio/loud.wav' });
      assert.equal(held.heldDb, Math.round(-held.musicDb * 10) / 10, 'how far the score was held under what was asked');

      // the voice is measured as it is mixed (one channel, panned), so the same take in two channels caps the same
      const dual = path.join(dir, 'vo-dual.wav');
      await runInJob(() => ffmpeg(['-y', '-i', voice, '-af', 'pan=stereo|c0=c0|c1=c0', '-c:a', 'pcm_s16le', dual], { timeoutMs: 20_000 }));
      assert.ok(Math.abs((await mix({ music: 'audio/loud.wav' }, dual)).musicDb - held.musicDb) <= 0.2, 'a dual-mono stereo voice');

      // only the part of the score that plays is measured: here the video's 8 s, not the 16 s after them
      const two = (file, first, rest) => runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', `aevalsrc='if(lt(t,8),${10 ** (first / 20)},${10 ** (rest / 20)})*sin(2*PI*1500*t)':s=48000:d=24`, '-c:a', 'pcm_s16le', path.join(dir, 'audio', file)], { timeoutMs: 20_000 }));
      await two('loud-start.wav', -6, -18);
      await two('quiet-start.wav', -30, -6);
      assert.ok(Math.abs((await mix({ music: 'audio/loud-start.wav' })).musicDb - held.musicDb) <= 0.2, 'a loud opening');
      assert.equal((await mix({ music: 'audio/quiet-start.wav' })).musicDb, 0, 'a quiet opening');
    } finally { rm(dir); }
  });

test('mixReelAudio (real ffmpeg): an SFX event lands at its time (+/- 20 ms)',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const dir = tmp('sfxpos');
    try {
      fs.mkdirSync(path.join(dir, 'audio'));
      const voice = path.join(dir, 'vo.wav');
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:d=5,volume=-30dB', '-ac', '1', '-c:a', 'pcm_s16le', voice], { timeoutMs: 20_000 }));
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=3000:sample_rate=44100:d=0.3', '-ac', '1', '-c:a', 'pcm_s16le', path.join(dir, 'audio', 'beep.wav')], { timeoutMs: 20_000 }));
      fs.writeFileSync(path.join(dir, 'audio', 'e.json'), JSON.stringify({ version: 1, events: [{ file: 'audio/beep.wav', t: 2.0, db: 0 }] }));
      const out = path.join(dir, 'mix.wav');
      await runInJob(() => mixReelAudio({ projectDir: dir, voiceFile: voice, durationS: 5, outWav: out, audioMix: { sfx: 'audio/e.json' } }));
      const hi = 'highpass=f=2500';
      const before = await db_meanVolume(out, `atrim=1.5:1.95,${hi}`);
      const during = await db_meanVolume(out, `atrim=2.02:2.28,${hi}`);
      const after = await db_meanVolume(out, `atrim=2.4:2.9,${hi}`);
      assert.ok(during - before > 25, `beep present at 2.0-2.3 s (during ${during}, before ${before})`);
      assert.ok(during - after > 25, `beep gone by 2.4 s (during ${during}, after ${after})`);
    } finally { rm(dir); }
  });

// ---- review fixes (3 Nov 2026): H1 tail of the score ---------------------------------------------------------

/** Wraps the real ffmpeg and keeps a copy of the float pass-1 mix (the mixer deletes it when it is done). */
function keepRawMix(keepAs) {
  return async (args, opts) => {
    const res = await ffmpeg(args, opts);
    if (args.includes('-filter_complex')) fs.copyFileSync(args.at(-1), keepAs);
    return res;
  };
}

test('mixReelAudio: the ducker detector is padded to the video length like the voice (graph check)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav' }, _ffmpeg: f });
    const detector = mixGraph(f.calls).split(';').find((s) => s.startsWith('[vo_b]'));
    assert.match(detector, /^\[vo_b\]apad=whole_dur=10,/, 'a sidechain that ends early stops sidechaincompress');
  } finally { rm(dir); }
});

test('mixReelAudio (real ffmpeg): a voice SHORTER than the video does not hard-cut the score when it ends (ducking on)',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const dir = tmp('tail');
    try {
      fs.mkdirSync(path.join(dir, 'audio'));
      const music = path.join(dir, 'audio', 'music.wav');
      const voice = path.join(dir, 'vo.wav');
      // a steady 200 Hz score for 8 s; the "voice" speaks for 3 s and its WAV ENDS there (no padding in the file)
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000:d=8', '-ac', '2', '-c:a', 'pcm_s16le', music], { timeoutMs: 20_000 }));
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:d=3', '-ac', '1', '-c:a', 'pcm_s16le', voice], { timeoutMs: 20_000 }));
      const raw = path.join(dir, 'kept-raw.wav');
      await runInJob(() => mixReelAudio({
        projectDir: dir, voiceFile: voice, durationS: 8, outWav: path.join(dir, 'mix.wav'),
        audioMix: { music: 'audio/music.wav' }, _ffmpeg: keepRawMix(raw),
      }));
      // after the voice ended (3 s) + the release time: 3.6 s .. 7.8 s must be the score at its own level
      const own = await db_meanVolume(music, 'atrim=3.6:7.8');
      const tail = await db_meanVolume(raw, 'atrim=3.6:7.8');
      assert.ok(Math.abs(tail - own) <= 3, `score tail ${tail} dB vs its own level ${own} dB (must be within 3 dB)`);
    } finally { rm(dir); }
  });

// ---- review fixes: M1 the stems from audio_reel.py are already ducked ----------------------------------------------

test('mixReelAudio: alreadyDucked true applies no sidechain duck, whatever duckDb says (graph check)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    for (const duckDb of [undefined, 9, 15]) {
      const f = fakeFfmpeg();
      const res = await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav', alreadyDucked: true, ...(duckDb === undefined ? {} : { duckDb }) }, _ffmpeg: f });
      const g = mixGraph(f.calls);
      assert.doesNotMatch(g, /sidechaincompress|vo_b|compand/, `duckDb=${duckDb}`);
      assert.match(g, /\[mus\]/);
      assert.equal(res.plan.alreadyDucked, true);
      assert.equal(res.plan.duckDb, 0, 'the plan reports the duck that is really applied');
    }
  } finally { rm(dir); }
});

test('mixReelAudio: alreadyDucked absent or false keeps the app ducker (default unchanged)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    for (const audioMix of [{ music: 'audio/music.wav' }, { music: 'audio/music.wav', alreadyDucked: false }]) {
      const f = fakeFfmpeg();
      const res = await mixReelAudio({ ...base(dir), audioMix, _ffmpeg: f });
      assert.match(mixGraph(f.calls), /sidechaincompress=/);
      assert.equal(res.plan.alreadyDucked, false);
      assert.equal(res.plan.duckDb, 9);
    }
  } finally { rm(dir); }
});

test('mixReelAudio: alreadyDucked must be a boolean (strings, numbers, null are refused before ffmpeg runs)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    for (const bad of ['true', 'yes', 1, 0, null, {}, []]) {
      const f = fakeFfmpeg();
      await assert.rejects(
        () => mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav', alreadyDucked: bad }, _ffmpeg: f }),
        (e) => e.code === 'reels_audio_input' && /alreadyDucked/.test(e.message),
        `alreadyDucked=${JSON.stringify(bad)}`,
      );
      assert.equal(f.calls.length, 0);
    }
  } finally { rm(dir); }
});

test('mixReelAudio (real ffmpeg): alreadyDucked leaves the score level alone while the voice speaks (no second duck)',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const dir = tmp('already');
    try {
      fs.mkdirSync(path.join(dir, 'audio'));
      const music = path.join(dir, 'audio', 'music.wav');
      const voice = path.join(dir, 'vo.wav');
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000:d=8', '-ac', '2', '-c:a', 'pcm_s16le', music], { timeoutMs: 20_000 }));
      await runInJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:d=4,apad=whole_dur=8', '-ac', '1', '-c:a', 'pcm_s16le', voice], { timeoutMs: 20_000 }));
      const depth = async (audioMix) => {
        const raw = path.join(dir, `raw-${JSON.stringify(audioMix).length}.wav`);
        await runInJob(() => mixReelAudio({ projectDir: dir, voiceFile: voice, durationS: 8, outWav: path.join(dir, 'mix.wav'), audioMix, _ffmpeg: keepRawMix(raw) }));
        const band = 'bandpass=f=200:width_type=h:w=60';
        return (await db_meanVolume(raw, `atrim=5.5:7.5,${band}`)) - (await db_meanVolume(raw, `atrim=1:3,${band}`));
      };
      const ducked = await depth({ music: 'audio/music.wav' });
      const already = await depth({ music: 'audio/music.wav', alreadyDucked: true });
      assert.ok(ducked > 7, `control: the app ducker still works (${ducked.toFixed(2)} dB)`);
      assert.ok(Math.abs(already) < 0.5, `no second duck: speaking vs silent differ by ${already.toFixed(2)} dB`);
    } finally { rm(dir); }
  });

// ---- review fixes: L1 the retry flags of an ffmpeg failure survive the wrapper --------------------------------------

test('mixReelAudio: an out-of-memory or timed-out ffmpeg stays retryable through the error wrapper; others stay final', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const { AppError } = await import('../src/core/errors.js');
  const dir = fakeProject();
  try {
    const oom = Object.assign(new AppError('media_failed', 'ffmpeg exited with code 1 (out of memory: close other apps): malloc failed', { retryable: true }), { outOfMemory: true });
    const timeout = new AppError('media_timeout', 'ffmpeg timed out after 300s', { retryable: true });
    const plain = new AppError('media_failed', 'ffmpeg exited with code 1: Invalid data found when processing input', { retryable: false });
    const cases = [
      ['out of memory', oom, { retryable: true, outOfMemory: true }],
      ['timeout', timeout, { retryable: true, outOfMemory: undefined }],
      ['plain failure', plain, { retryable: false, outOfMemory: undefined }],
      ['non-AppError', new Error('boom'), { retryable: false, outOfMemory: undefined }],
    ];
    for (const [name, thrown, want] of cases) {
      const _ffmpeg = async () => { throw thrown; };
      await assert.rejects(
        () => mixReelAudio({ ...base(dir), _ffmpeg }),
        (e) => {
          assert.equal(e.code, 'reels_audio_mix_failed', name);
          assert.equal(e.retryable, want.retryable, `${name}: retryable`);
          assert.equal(e.outOfMemory, want.outOfMemory, `${name}: outOfMemory marker`);
          return true;
        },
        name,
      );
    }
  } finally { rm(dir); }
});

test('mixReelAudio: a retryable wrapper error is what the job worker would retry (Boolean(err.retryable))', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const { AppError } = await import('../src/core/errors.js');
  const dir = fakeProject();
  try {
    const _ffmpeg = async () => { throw new AppError('media_timeout', 'ffmpeg timed out after 300s', { retryable: true }); };
    const err = await mixReelAudio({ ...base(dir), _ffmpeg }).catch((e) => e);
    assert.ok(err instanceof AppError);
    assert.match(err.message, /timed out/);
    assert.equal(Boolean(err.retryable), true);
  } finally { rm(dir); }
});

// ---- review fixes: L2 a corrupt input keeps its reason, loses its path ---------------------------------------------

test('mixReelAudio: a corrupt music.wav error keeps the reason and shows no path (folder AND file name with spaces)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = tmp('my project');
  try {
    fs.mkdirSync(path.join(dir, 'audio', 'sfx'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets', 'vo.wav'), WAV_STUB);
    fs.writeFileSync(path.join(dir, 'audio', 'my song.wav'), WAV_STUB);
    const _ffmpeg = async (args) => {
      const music = args[args.indexOf('-i', args.indexOf('-i') + 1) + 1];
      throw Object.assign(new Error(`ffmpeg exited with code 1: ${music}: Invalid data found when processing input`), { code: 'media_failed' });
    };
    await assert.rejects(
      () => mixReelAudio({ ...base(dir), audioMix: { music: 'audio/my song.wav' }, _ffmpeg }),
      (e) => {
        assert.equal(e.code, 'reels_audio_mix_failed');
        assert.match(e.message, /Invalid data found when processing input/, 'the reason must survive');
        assert.ok(!e.message.includes(dir) && !e.message.includes('my project'), `folder leaked: ${e.message}`);
        assert.ok(!/song\.wav|my song/.test(e.message), `file name leaked: ${e.message}`);
        assert.doesNotMatch(e.message, /[A-Za-z]:[\\/]/);
        return true;
      },
    );
  } finally { rm(dir); }
});

// ---- review fixes: security — ffmpeg picks a format by CONTENT, so a ".wav" can be a DASH playlist ------------------
// A music/sample/voice file that is really a DASH (or HLS, or ffconcat) playlist would make ffmpeg open whatever
// the playlist points to, outside the project. Two layers: a RIFF....WAVE header check before ffmpeg runs, and
// "-protocol_whitelist file -f wav" before each WAV input of the mix command (the format is then NOT guessed).

const WAV_INPUT_FLAGS = ['-protocol_whitelist', 'file', '-f', 'wav'];

const dashMpd = (outsideFile) => `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT5S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
<Period><AdaptationSet mimeType="audio/mp4"><Representation id="a" bandwidth="64000" codecs="mp4a.40.2"><BaseURL>file:///${outsideFile.split(path.sep).join('/')}</BaseURL><SegmentBase indexRange="0-100"/></Representation></AdaptationSet></Period></MPD>`;

test('mixReelAudio: each WAV input of the mix command is forced to the wav demuxer with only the file protocol', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), _ffmpeg: f });
    const args = f.calls[0].args;
    const at = args.flatMap((a, i) => (a === '-i' ? [i] : []));
    assert.equal(at.length, 4, 'voice, music, 2 SFX samples');
    for (const i of at) assert.deepEqual(args.slice(i - 4, i), WAV_INPUT_FLAGS, `before input ${path.basename(args[i + 1])}`);
    // the measure and apply passes read the mixer's own raw file: unchanged
    for (const call of f.calls.slice(1)) assert.ok(!call.args.includes('-protocol_whitelist'));
  } finally { rm(dir); }
});

const NOT_WAV = [
  ['DASH playlist', () => Buffer.from(dashMpd(path.join(os.tmpdir(), 'asm-c3-outside', 'secret.m4a')))],
  ['HLS playlist', () => Buffer.from('#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n')],
  ['ffconcat script', () => Buffer.from("ffconcat version 1.0\nfile 'secret.wav'\n")],
  ['RIFF but not WAVE', () => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('AVI '), Buffer.alloc(52)])],
  ['WAVE without RIFF', () => Buffer.concat([Buffer.from('JUNK'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(52)])],
  ['shorter than the header', () => Buffer.from('RIFF')],
  ['all zeros', () => Buffer.alloc(64)],
];

for (const [name, content] of NOT_WAV) {
  test(`mixReelAudio: a .wav that is really a ${name} is refused before ffmpeg runs (voice, music and SFX sample)`, async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    for (const target of ['assets/vo.wav', 'audio/music.wav', 'audio/sfx/hit.wav']) {
      const dir = fakeProject();
      try {
        fs.writeFileSync(path.join(dir, target), content());
        const f = fakeFfmpeg();
        await assert.rejects(
          () => mixReelAudio({ ...base(dir), _ffmpeg: f }),
          (e) => {
            assert.equal(e.code, 'reels_audio_input', target);
            assert.match(e.message, /is not a WAV file/, target);
            assert.ok(!e.message.includes(dir) && !e.message.includes('secret'), `no path or content in: ${e.message}`);
            return true;
          },
          target,
        );
        assert.equal(f.calls.length, 0, `ffmpeg must not run for ${target}`);
      } finally { rm(dir); }
    }
  });
}

test('mixReelAudio: RIFF and RF64 WAV headers are accepted (long recordings are written as RF64)', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    fs.writeFileSync(path.join(dir, 'audio', 'music.wav'), Buffer.concat([Buffer.from('RF64'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(52)]));
    const f = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), _ffmpeg: f });
    assert.equal(f.calls.length, 3);
  } finally { rm(dir); }
});

test('mixReelAudio (real ffmpeg): a DASH playlist named .wav is refused and nothing it points to is opened',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const dir = tmp('dash');
    const outside = tmp('dash-outside');
    try {
      fs.mkdirSync(path.join(dir, 'audio'));
      const secret = path.join(outside, 'secret.m4a');
      fs.writeFileSync(secret, Buffer.from('not really audio'));
      fs.writeFileSync(path.join(dir, 'audio', 'music.wav'), dashMpd(secret));
      const voice = path.join(dir, 'vo.wav');
      await monoWav(voice, 2);
      const seen = [];
      const spy = async (args, opts) => { seen.push(args); return ffmpeg(args, opts); };
      await assert.rejects(
        () => runInJob(() => mixReelAudio({ projectDir: dir, voiceFile: voice, durationS: 2, outWav: path.join(dir, 'mix.wav'), audioMix: { music: 'audio/music.wav' }, _ffmpeg: spy })),
        (e) => e.code === 'reels_audio_input' && /is not a WAV file/.test(e.message) && !e.message.includes(outside),
      );
      assert.equal(seen.length, 0, 'ffmpeg never started, so it cannot have opened the outside file');
    } finally { rm(dir); rm(outside); }
  });

test('mixReelAudio (real ffmpeg): the flags in the mix command keep ffmpeg from following a DASH playlist hidden in a .wav',
  { skip: !HAVE_FFMPEG && 'FFmpeg not installed' },
  async () => {
    const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
    const { locateFfmpeg } = await import('../src/media/ffmpeg.js');
    const { spawnSync } = await import('node:child_process');
    const fx = await jobFixture();
    const outside = tmp('dash-outside2');
    try {
      // 1. the flags the mixer really emits for a good music file
      const seen = [];
      const spy = async (args, opts) => { seen.push(args); return ffmpeg(args, opts); };
      await runInJob(() => mixReelAudio({
        projectDir: fx.projectDir, voiceFile: fx.voice, durationS: 3.5, outWav: path.join(fx.dir, 'mix.wav'),
        audioMix: { music: 'audio/music.wav' }, _ffmpeg: spy,
      }));
      const mixArgs = seen[0];
      const musicAt = mixArgs.findIndex((a, i) => a === '-i' && mixArgs[i + 1].endsWith('music.wav'));
      const flags = mixArgs.slice(musicAt - 4, musicAt);
      assert.deepEqual(flags, WAV_INPUT_FLAGS);
      // 2. a playlist that points outside, opened with and without those flags
      const secret = path.join(outside, 'secret.m4a');
      fs.writeFileSync(secret, Buffer.from('not really audio'));
      const playlist = path.join(outside, 'fake.wav');
      fs.writeFileSync(playlist, dashMpd(secret));
      const open = (pre) => spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-nostdin', ...pre, '-i', playlist, '-f', 'null', '-'], { encoding: 'utf8', timeout: 30_000 });
      const control = open([]);
      const guarded = open(flags);
      assert.ok(String(control.stderr).includes('secret.m4a'), 'control: without the flags this ffmpeg DOES open the file the playlist points to');
      assert.ok(!String(guarded.stderr).includes('secret.m4a'), `with the flags it must not: ${String(guarded.stderr).slice(-300)}`);
      assert.notEqual(guarded.status, 0, 'the fake wav is rejected');
    } finally { rm(fx.dir); rm(outside); }
  });

// ---- review fixes: L4 one home for the shared constants -------------------------------------------------------------

test('constants: the pan and the -14 LUFS default come from hf-loudness.js, the mixer uses the same ones', async () => {
  const loud = await import('../src/media/hf-loudness.js');
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  assert.equal(loud.PAN_FACTOR, '0.70795');
  assert.equal(loud.DEFAULT_TARGET_LUFS, -14);
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg();
    const res = await mixReelAudio({ ...base(dir), audioMix: { music: 'audio/music.wav' }, _ffmpeg: f });
    const voiceChain = mixGraph(f.calls).split(';').find((s) => s.startsWith('[0:a]'));
    assert.ok(voiceChain.includes(`pan=stereo|c0=${loud.PAN_FACTOR}*c0|c1=${loud.PAN_FACTOR}*c0`), voiceChain);
    assert.equal(res.targetLufs, loud.DEFAULT_TARGET_LUFS);
    assert.match(f.calls[1].args.join(' '), new RegExp(`loudnorm=I=${loud.DEFAULT_TARGET_LUFS}:`));
    // finalizeHfAudio still pans with the very same factor (OFF path unchanged)
    const seen = [];
    await loud.finalizeHfAudio('r.mp4', 'v.wav', 'o.mp4', { _ffmpeg: async (a) => { seen.push(a); return {}; }, _audioStats: async () => ({ integratedLufs: -14 }) });
    assert.ok(seen[0].join(' ').includes(`pan=stereo|c0=${loud.PAN_FACTOR}*c0|c1=${loud.PAN_FACTOR}*c0`));
  } finally { rm(dir); }
});

test('mixReelAudio: all three ffmpeg passes get the same 5-minute time limit', async () => {
  const { mixReelAudio } = await import('../src/jobs/reels-audio-mix.js');
  const dir = fakeProject();
  try {
    const f = fakeFfmpeg();
    await mixReelAudio({ ...base(dir), _ffmpeg: f });
    assert.deepEqual(f.calls.map((c) => c.opts.timeoutMs), [300_000, 300_000, 300_000]);
  } finally { rm(dir); }
});

test('stripAbsPaths: one implementation in src/core, re-exported by reels-render.js (same behaviour for every caller)', async () => {
  const util = await import('../src/core/strip-paths.js');
  const render = await import('../src/jobs/reels-render.js');
  assert.equal(render.stripAbsPaths, util.stripAbsPaths);
  assert.equal(util.stripAbsPaths('C:\\a\\b.wav: Invalid data'), '<path>: Invalid data');
});
