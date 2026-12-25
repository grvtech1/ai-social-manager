// The whole chain for ONE real repair shot, nothing faked: the real 3D engine renders a 3-second repair master, the worker makes its sound pair with the real sound engine, the shot is saved
// (copy, check, one transaction) and the saved files are measured: loudness and true peak of the stem, where its contact sound starts against the contact frame of the real picture.
// Runs only when ASM_TEST_REAL_TOOLS names a JSON file with the machine tools (the same keys as data/local-tools.json: reelChromeExe, reelPuppeteerDir, pythonExe, ...) AND
// ASM_TEST_REAL_SHOT=1; otherwise it is SKIPPED, which means unverified. ASM_TEST_REAL_OUT (a folder) receives the saved files and the measurements. One heavy test: run it behind the shared render lock.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { engineReelsJob } from '../src/jobs/engine-reels.js';
import { promoteShot } from '../src/looks/shot-promote.js';
import { locateFfmpeg } from '../src/media/ffmpeg.js';
import { finishPreview, queueShotJob, setLook, world3d } from './looks-master-helpers.js';

const TOOLS_FILE = process.env.ASM_TEST_REAL_TOOLS;
const ON = Boolean(TOOLS_FILE) && process.env.ASM_TEST_REAL_SHOT === '1';
const SECONDS = 3;
const RATE = 48000;
const FRAME = RATE / 30;

const run = (args) => spawnSync(locateFfmpeg().ffmpeg, args, { maxBuffer: 512 * 1024 * 1024, windowsHide: true });

/** Mean absolute difference of each frame to the one before it (a small gray picture), frame 0 = 0. */
function motionSeries(video) {
  const w = 135;
  const h = 240;
  const raw = run(['-v', 'error', '-i', video, '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-']).stdout;
  const frames = raw.length / (w * h);
  const out = [0];
  for (let f = 1; f < frames; f += 1) {
    let sum = 0;
    for (let i = 0; i < w * h; i += 1) sum += Math.abs(raw[f * w * h + i] - raw[(f - 1) * w * h + i]);
    out.push(Math.round((sum / (w * h)) * 1000) / 1000);
  }
  return out;
}

/** Loudness of a file as ffmpeg's ebur128 reports it: integrated LUFS, loudness range, true peak (dBFS). */
function loudness(file) {
  const text = run(['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr.toString();
  const summary = text.slice(text.lastIndexOf('Summary:'));
  const num = (re) => { const s = re.exec(summary)?.[1]; return s === '-inf' ? -Infinity : Number(s); };
  return { integratedLufs: num(/I:\s+(-?[\d.]+|-inf) LUFS/), loudnessRangeLu: num(/LRA:\s+(-?[\d.]+) LU/), truePeakDbfs: num(/Peak:\s+(-?[\d.]+|-inf) dBFS/) };
}

/** The 16-bit stereo samples of the stem (after its 44-byte header) as one array of the louder channel per sample. */
function envelopeOf(wav) {
  const n = (wav.length - 44) / 4;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) out[i] = Math.max(Math.abs(wav.readInt16LE(44 + i * 4)), Math.abs(wav.readInt16LE(46 + i * 4))) / 32768;
  return out;
}

test('REAL: a 3 s repair shot is rendered, gets its sound, is saved, and the sound lands on the contact frame', { skip: ON ? false : 'ASM_TEST_REAL_TOOLS and ASM_TEST_REAL_SHOT=1 are not set: unverified', timeout: 1_200_000 }, async (t) => {
  const tools = JSON.parse(fs.readFileSync(TOOLS_FILE, 'utf8'));
  const w = world3d(t, { promotion: true });
  setLook(w, 's1', '3d');
  finishPreview(w, queueShotJob(w, { mode: 'preview', seconds: SECONDS, action: 'repair' }));
  const entry = queueShotJob(w, { mode: 'master', seconds: SECONDS, action: 'repair' });
  const logs = [];
  const result = await engineReelsJob({
    db: null, jobId: entry.job.id, payload: entry.payload, reelsRoot: w.root, log: (m, d, l = 'info') => logs.push(`${l}: ${m}`),
    settings: { engineReels: { enabled: true, shotPromotion: true, minFreeDiskMB: 600, minFreeMemoryMB: 1000, cacheMaxMB: 400, lockWaitMinutes: 1 } },
    _tools: { ...tools, reelEngineScratchDir: w.scratch }, _env: {},
  });
  assert.equal(result.template, 'repair3d');
  assert.ok(['ready', 'fallback'].includes(result.soundState), `the sound state is ${result.soundState}: ${logs.filter((l) => l.startsWith('warn')).join(' | ')}`);
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ?, finished_at = ? WHERE id = ?", JSON.stringify(result), new Date().toISOString(), entry.job.id);

  const answer = await promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: entry.job.id });
  assert.equal(answer.sound, 'saved');
  const row = w.db.get("SELECT * FROM assets WHERE id = ?", answer.assetId);
  const stemFile = row.path.replace(/\.mp4$/, '.stem.wav');
  const shot = JSON.parse(row.meta_json).shot;

  // the sound
  const wav = fs.readFileSync(stemFile);
  const env = envelopeOf(wav);
  const contactSample = result.seatFrame * FRAME;
  const window = env.subarray(contactSample - FRAME, contactSample + 3 * FRAME);
  const peak = Math.max(...window);
  const onset = contactSample - FRAME + window.findIndex((v) => v >= 0.1 * peak);
  const loud = loudness(stemFile);

  // the picture
  const motion = motionSeries(row.path);
  const frames = motion.length;
  const sum = (a, b) => motion.slice(a, b).reduce((x, y) => x + y, 0);
  const report = {
    seconds: SECONDS, frames, seatFrame: result.seatFrame, soundState: result.soundState, contactSample, soundOnsetSample: onset, onsetMinusContactSamples: onset - contactSample,
    onsetMinusContactFrames: Math.round(((onset - contactSample) / FRAME) * 1000) / 1000, receiptAttackSample: JSON.parse(fs.readFileSync(stemFile.replace('.stem.wav', '.sfx-receipt.json'), 'utf8')).events[1].attackSample,
    stem: loud, stemBytes: wav.length, motionBeforeContact: sum(result.seatFrame - 6, result.seatFrame), motionAfterContact: sum(result.seatFrame, result.seatFrame + 7), motion: motion.map((m, i) => [i, m]).slice(result.seatFrame - 8, result.seatFrame + 10),
    manifestEvents: shot.events, logs,
  };
  const out = process.env.ASM_TEST_REAL_OUT;
  if (out) {
    fs.mkdirSync(out, { recursive: true });
    for (const file of [row.path, stemFile, stemFile.replace('.stem.wav', '.sfx-receipt.json')]) fs.copyFileSync(file, path.join(out, path.basename(file).replace(/^ast_[a-z0-9]+/, 'shot')));
    run(['-y', '-v', 'error', '-i', row.path, '-vf', `select='between(n,${result.seatFrame - 4},${result.seatFrame + 7})',scale=270:480,tile=12x1`, '-frames:v', '1', path.join(out, 'contact-sheet.png')]);
    fs.writeFileSync(path.join(out, 'measure.json'), JSON.stringify(report, null, 2));
  }
  assert.equal(frames, SECONDS * 30, 'the picture has the frames of the shot');
  assert.ok(!Number.isNaN(loud.integratedLufs) && !Number.isNaN(loud.truePeakDbfs), 'loudness and true peak were measured on the saved stem');
  assert.ok(Number.isFinite(loud.truePeakDbfs) && loud.truePeakDbfs <= -1, `true peak ${loud.truePeakDbfs} dBFS is under -1`);
  assert.ok(onset - contactSample >= -1 && onset - contactSample <= FRAME + 1, `the sound starts within one frame after the contact (${onset - contactSample} samples)`);
  assert.ok(report.motionBeforeContact > 0 && report.motionAfterContact > 0, 'the picture moves before and after the contact');
});
