// Slice 1A B2 pass condition (HEAVY: Chrome + the engine's render lock; runs only with ASM_HEAVY_TESTS=1): a NATIVE exact range
// preview made by the app's engine.reels job with the REAL vendored engine (preview.mjs) on B1's offline 3D fixture. The range
// 0.9-2.7 s starts after zero and ends inside the reel's (single) cache window. Verified on the file the app serves: its first frame
// is reel frame 27 (compared with the app's own whole-reel preview), it holds exactly 54 frames from pts 0, the sound starts at the
// range start (each cue within one frame of reel time - 0.9 s), and the app's player model (previewClock) agrees with all of it.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { engineReelsJob } from '../src/jobs/engine-reels.js';
import { CUES, writeBeepWav, decodeAudio, onsets, videoClock, frameRgb, mad } from './engine/helpers/range-fixture.mjs';

const skip = process.env.ASM_HEAVY_TESTS !== '1' && 'heavy (opens Chrome, takes the render lock): set ASM_HEAVY_TESTS=1';
const FX = path.join(import.meta.dirname, 'engine', 'fixtures');
const FRAME = 1 / 30;

test('native exact preview 0.9-2.7 s through the app job: first frame, sound origin, duration and the player clock', { skip, timeout: 1_200_000 }, async (t) => {
  globalThis.document ??= { querySelector: () => null };
  const { previewClock } = await import('../public/js/views/studio-reelengine.js');
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'eng-rb-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const reelsRoot = path.join(base, 'reels');
  const projectDir = path.join(reelsRoot, 'rangefx');
  fs.mkdirSync(path.join(projectDir, 'scenes'), { recursive: true });
  for (const f of ['scenes/card.js', 'scenes/num.js', 'mouth.json']) fs.copyFileSync(path.join(FX, f), path.join(projectDir, f));
  const raw = JSON.parse(fs.readFileSync(path.join(FX, 'range.spec.json'), 'utf8'));
  fs.writeFileSync(path.join(projectDir, 'reel.spec.json'), JSON.stringify({ ...raw, audio: { mix: 'mix.wav' } }));
  writeBeepWav(path.join(projectDir, 'mix.wav'), raw.duration, CUES);
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const settings = { engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 1000, cacheMaxMB: 400, lockWaitMinutes: 20 } };
  const logs = [];
  // this PC's programs, named the way the app names them (local-tools.json / REEL_* env): optional overrides for a PC whose defaults are not set up
  const env = Object.fromEntries([['REEL_CHROME', process.env.ASM_TEST_REEL_CHROME], ['REEL_PUPPETEER', process.env.ASM_TEST_REEL_PUPPETEER]].filter(([, v]) => v));
  const named = { animatedRigDir: process.env.ASM_TEST_RIG_DIR, pythonExe: process.env.ASM_TEST_PY, animatedRhubarbPath: process.env.ASM_TEST_RHUBARB };
  const tools = { reelEngineScratchDir: scratch, ...Object.fromEntries(Object.entries(named).filter(([, v]) => v)) };
  const job = (payload) => engineReelsJob({
    db: null, settings, reelsRoot, log: (m, _d, l = 'info') => logs.push(`${l}: ${m}`),
    payload: { projectDir, specFile: path.join(projectDir, 'reel.spec.json'), mode: 'preview', ...payload }, _tools: tools, _env: env,
  });

  let out;
  try {
    out = await job({ range: { start: 0.9, end: 2.7 } });
  } catch (err) {
    t.diagnostic(`${logs.slice(-25).join('\n')}\ndetails: ${JSON.stringify(err.details ?? null)}`);
    throw err;
  }
  assert.deepEqual(out.range, { f0: 27, f1: 81, frames: 54, start: 0.9, end: 2.7, fps: 30 });
  assert.equal(out.previewFile, 'runs/range-27-81/preview.mp4');
  assert.equal(out.previewAudio, 'mix');
  assert.equal(out.audioMode, 'full');
  const file = path.join(scratch, out.reelId, ...out.previewFile.split('/'));
  const clock = previewClock(out.range);

  // duration and the display clock: exactly 54 frames, the first at pts 0, on the 1/30 grid; the player model says the same length
  const v = videoClock(file);
  assert.equal(v.frames, 54);
  assert.equal(v.pts[0], 0);
  assert.ok(v.pts.every((p, i) => Math.abs(p - i * FRAME) < 1e-3), 'every frame on the 1/30 s grid from 0');
  assert.ok(Math.abs(v.videoDur - clock.durationS) <= FRAME + 1e-3, `video ${v.videoDur} s vs clock ${clock.durationS} s`);
  assert.equal(clock.frameAt(v.pts[0]), 27);
  assert.equal(clock.frameAt(v.pts.at(-1)), 80);

  // sound origin: each cue inside the range is heard at (reel time - range start) within one frame, which is clock.playerAt(reel time)
  const heard = onsets(decodeAudio(file));
  const inside = CUES.filter((c) => c.t >= 0.9 && c.t < 2.7);
  assert.equal(heard.length, inside.length, JSON.stringify(heard));
  const errs = inside.map((c, i) => heard[i].t - clock.playerAt(c.t));
  errs.forEach((e, i) => assert.ok(Math.abs(e) <= FRAME, `cue ${inside[i].hz} Hz: heard ${heard[i].t.toFixed(4)} s, clock says ${clock.playerAt(inside[i].t)} s`));
  t.diagnostic(`sound origin errors ms: ${errs.map((e) => (e * 1000).toFixed(2)).join(', ')}; frames ${v.frames}; videoDur ${v.videoDur}`);

  // the actual first frame: the app's own whole-reel preview (render.mjs, same size) at frame 27 is the range preview's frame 0
  const whole = await job({});
  const wholeFile = path.join(scratch, whole.reelId, ...whole.previewFile.split('/'));
  const first = frameRgb(file, 0);
  const at27 = mad(first, frameRgb(wholeFile, 27));
  const at26 = mad(first, frameRgb(wholeFile, 26));
  const at28 = mad(first, frameRgb(wholeFile, 28));
  t.diagnostic(`first frame MAD vs whole-reel frame 26 / 27 / 28: ${at26.toFixed(2)} / ${at27.toFixed(2)} / ${at28.toFixed(2)}`);
  assert.ok(at27 < 2, `frame 0 is reel frame 27 (MAD ${at27})`);
  assert.ok(at27 <= at26 && at27 <= at28, 'and not a neighbour');
  assert.ok(fs.existsSync(file), 'the whole-reel preview did not touch the range preview');
});
