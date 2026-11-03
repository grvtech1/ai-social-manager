// Real-footage acceptance for the C3 port: original score + SFX mixed under the narration.
//
// Takes the REAL ai-bijli reel files (voice + the score and SFX that audio_reel.py already produced), copies them
// into a scratch "project" OUTSIDE the repo, runs the app's mixer (src/jobs/reels-audio-mix.js) and the app's
// finalize step on a tiny black video of the same length, and prints the measured loudness / true peak / length.
// Read-only on the source reel; writes only under the scratch folder (default C:\tmp\c3-audio), which it removes
// at the end unless --keep is given.
//
//   node scripts/acceptance/reels-audio-mix.mjs [--keep] [--duck=9] [--out=C:\tmp\c3-audio]
//
// Exit 0 when LUFS is -14 +/-0.5 and true peak <= -1 dBTP (on the mix WAV and on the finished AAC MP4), else 1.
// Exit 2 when the source files are not there.
import fs from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const REEL = process.env.C3_REEL_DIR ?? 'C:\\Users\\Gaurav\\Documents\\AI-PopUp-work\\reels\\ai-bijli';
const SCRATCH = path.resolve(args.out ?? 'C:\\tmp\\c3-audio');
const DUCK_DB = args.duck === undefined ? 9 : Number(args.duck);
const SOURCES = {
  voice: path.join(REEL, 'voice', 'vo', 'vo.wav'),
  music: path.join(REEL, 'audio', 'music.wav'),
  sfx: path.join(REEL, 'audio', 'sfx.wav'),
};
for (const [k, f] of Object.entries(SOURCES)) {
  if (!fs.existsSync(f)) { console.error(`Source ${k} not found: ${f}`); process.exit(2); }
}
if (SCRATCH.toLowerCase().startsWith(path.resolve(import.meta.dirname, '..', '..').toLowerCase())) {
  console.error('The scratch folder must be outside the repo.');
  process.exit(1);
}

// A throw-away data dir so importing the app modules can never touch real data.
process.env.ASM_DATA_DIR = path.join(SCRATCH, 'data');
fs.mkdirSync(process.env.ASM_DATA_DIR, { recursive: true });
const { ffmpeg, audioStats, probe, durationOf } = await import('../../src/media/ffmpeg.js');
const { withJobContext } = await import('../../src/core/job-context.js');
const { mixReelAudio } = await import('../../src/jobs/reels-audio-mix.js');
const { finalizeHfAudio } = await import('../../src/media/hf-loudness.js');

const ctrl = new AbortController();
const inJob = (fn) => withJobContext({ signal: ctrl.signal, active: true, ownsLease: () => true }, fn);
const round = (n, d = 2) => Number(n.toFixed(d));

let failed = false;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
  if (!ok) failed = true;
};

try {
  // scratch project: voice + score + an SFX events file that places the real SFX bed at t = 0
  const project = path.join(SCRATCH, 'bijli-project');
  fs.mkdirSync(path.join(project, 'voice'), { recursive: true });
  fs.mkdirSync(path.join(project, 'audio'), { recursive: true });
  fs.copyFileSync(SOURCES.voice, path.join(project, 'voice', 'vo.wav'));
  fs.copyFileSync(SOURCES.music, path.join(project, 'audio', 'music.wav'));
  fs.copyFileSync(SOURCES.sfx, path.join(project, 'audio', 'sfx.wav'));
  fs.writeFileSync(path.join(project, 'audio', 'sfx_events.json'),
    JSON.stringify({ version: 1, events: [{ file: 'audio/sfx.wav', t: 0, db: 0 }] }));

  const durationS = await inJob(() => durationOf(path.join(project, 'audio', 'music.wav')));
  console.log(`inputs: voice ${round(await inJob(() => durationOf(SOURCES.voice)))} s, score ${round(durationS)} s, duck ${DUCK_DB} dB`);

  // reference: the numpy mix the Python script made (not normalised) — for context only
  const refFile = path.join(REEL, 'audio', 'mix.wav');
  if (fs.existsSync(refFile)) {
    const ref = await inJob(() => audioStats(refFile));
    console.log(`reference audio_reel.py mix.wav: ${ref.integratedLufs} LUFS, ${ref.truePeakDbfs} dBTP`);
  }

  const outWav = path.join(SCRATCH, 'bijli-mix.wav');
  const started = Date.now();
  const res = await inJob(() => mixReelAudio({
    projectDir: project,
    voiceFile: path.join(project, 'voice', 'vo.wav'),
    durationS,
    outWav,
    audioMix: { music: 'audio/music.wav', sfx: 'audio/sfx_events.json', duckDb: DUCK_DB },
    signal: ctrl.signal,
  }));
  const st = await inJob(() => audioStats(outWav));
  const p = await inJob(() => probe(outWav));
  const wavDur = Number(p.format.duration);
  console.log(`mix took ${round((Date.now() - started) / 1000, 1)} s; sfx events ${res.sfxCount}; wav ${(fs.statSync(outWav).size / 1048576).toFixed(1)} MB`);
  check('mix WAV loudness', Math.abs(st.integratedLufs + 14) <= 0.5, `${st.integratedLufs} LUFS (want -14 +/-0.5)`);
  check('mix WAV true peak', st.truePeakDbfs <= -1, `${st.truePeakDbfs} dBTP (want <= -1)`);
  check('mix WAV stereo 48k', p.streams[0].channels === 2 && Number(p.streams[0].sample_rate) === 48000, `${p.streams[0].channels} ch @ ${p.streams[0].sample_rate} Hz`);
  check('mix WAV length', Math.abs(wavDur - durationS) < 0.05, `${round(wavDur, 3)} s (want ${round(durationS, 3)} s)`);

  // the whole job path: finalize the mix into an MP4 (AAC) with the app's own function
  const rawMp4 = path.join(SCRATCH, 'raw.mp4');
  await inJob(() => ffmpeg(['-y', '-f', 'lavfi', '-i', `color=c=black:s=320x568:r=24:d=${durationS}`,
    '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:d=${durationS}`, '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-shortest', rawMp4], { timeoutMs: 120_000 }));
  const finalMp4 = path.join(SCRATCH, 'bijli-final.mp4');
  const fin = await inJob(() => finalizeHfAudio(rawMp4, outWav, finalMp4, { signal: ctrl.signal, premixed: true, targetLufs: res.targetLufs }));
  const fst = await inJob(() => audioStats(finalMp4));
  const fp = await inJob(() => probe(finalMp4));
  const audio = fp.streams.find((s) => s.codec_type === 'audio');
  check('final MP4 loudness (finalizeHfAudio)', Math.abs(fin.lufs + 14) <= 0.5, `${fin.lufs} LUFS`);
  check('final MP4 true peak (after AAC)', fst.truePeakDbfs <= -1, `${fst.truePeakDbfs} dBTP (want <= -1)`);
  check('final MP4 audio', audio.codec_name === 'aac' && audio.channels === 2, `${audio.codec_name} ${audio.channels} ch`);
  check('final MP4 length', Math.abs(Number(fp.format.duration) - durationS) < 0.1, `${round(Number(fp.format.duration), 3)} s`);
} catch (err) {
  console.error(`FAILED: ${err.code ?? ''} ${String(err.message).replace(/[A-Za-z]:[\\/][^\n"']*/g, '<path>')}`);
  failed = true;
} finally {
  // Remove only what this script created (never the scratch folder itself, which may hold other things).
  if (!args.keep) {
    for (const name of ['bijli-project', 'data', 'bijli-mix.wav', 'bijli-mix.raw.wav', 'raw.mp4', 'bijli-final.mp4']) {
      fs.rmSync(path.join(SCRATCH, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  } else console.log(`kept scratch files in ${SCRATCH}`);
}
process.exit(failed ? 1 : 0);
