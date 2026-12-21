// P01 A2 (T5 timing): ONE decision of how long a line is, used by the board, the 3D length check and the 3D job. A 3D preview
// is matched to its line by the words; when the voice of the same words gets longer or shorter, the old preview is kept and
// marked out of date ("stale"), never made again by itself. One output frame (1/30 s) of difference is allowed.
import './helpers.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stableReelId } from '../src/jobs/engine-reels.js';
import { speechText } from '../src/media/tts.js';
import { lineTiming, shotSeconds, tooLongFor3d } from '../src/looks/line-seconds.js';
import { makeState } from '../src/looks/make-state.js';
import { remakeShot } from '../src/looks/remake-service.js';
import { setOwnerLook, looksView } from '../src/looks/service.js';
import { startShot } from '../src/looks/shot-render.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { lineHash } from '../src/looks/text-hash.js';
import { OK_CHECKS, SIGNAL_DEPS, SPLIT, setupScript, voiceAsset } from './looks-make-helpers.js';

const fingerprint = (pkg) => crypto.createHash('sha256').update(pkg.scenes.filter((s) => s.narration).map((s) => speechText(s.narration)).join('\n')).digest('hex');

/** A scripted video with 3D on, s1 picked as 3D, a reels folder and an engine scratch folder of its own. */
function world(t) {
  const f = setupScript({ presenter: SPLIT });
  f.settings = { ...f.settings, engineReels: { ...f.settings.engineReels, enabled: true } };
  f.ctx = { ...f.ctx, settings: f.settings };
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'timing-3d-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const root = path.join(base, 'reels');
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(root);
  fs.mkdirSync(scratch);
  // The reels folder and the engine scratch folder (where a finished preview lives) are read from these, as the app reads them.
  const before = { root: process.env.ASM_REELS_PROJECTS_ROOT, scratch: process.env.REEL_SCRATCH };
  process.env.ASM_REELS_PROJECTS_ROOT = root;
  process.env.REEL_SCRATCH = scratch;
  t.after(() => {
    if (before.root === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
    else process.env.ASM_REELS_PROJECTS_ROOT = before.root;
    if (before.scratch === undefined) delete process.env.REEL_SCRATCH;
    else process.env.REEL_SCRATCH = before.scratch;
  });
  setOwnerLook(f.ctx, f.item.id, 's1', { look: '3d', rev: 0 });
  const text = (id) => f.pkg.scenes.find((s) => s.id === id).narration;
  const shot = { contentId: f.item.id, versionId: f.version.id, lineId: 's1', look: '3d', textHash: lineHash(text('s1')) };
  /** A finished 3D preview of s1 that is `seconds` long, with its file in the engine scratch folder. */
  const made = (seconds) => {
    const { job } = startShot({ ...f.ctx, reelsRoot: root }, shot, { seconds });
    const payload = JSON.parse(f.db.get('SELECT payload_json FROM jobs WHERE id = ?', job.id).payload_json);
    const frames = Math.round(seconds * 30);
    const result = {
      mode: 'preview', reelId: stableReelId(payload.projectDir, path.basename(payload.specFile)), previewFile: `runs/range-0-${frames}/preview.mp4`, bytes: 10, sha256: null, previewAudio: 'none',
      range: { f0: 0, f1: frames, frames, start: 0, end: frames / 30, fps: 30 }, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null,
    };
    f.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify(result), job.id);
    const file = path.join(scratch, result.reelId, ...result.previewFile.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.alloc(2)]));
    return job.id;
  };
  const voice = (perLine) => voiceAsset(f.db, { contentId: f.item.id, ids: f.lineIds, fingerprint: fingerprint(f.pkg), perLine, name: `voice-${perLine}.wav` });
  const read = () => makeState(f.ctx, f.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  const jobs = () => f.db.get('SELECT COUNT(*) AS n FROM jobs').n;
  const lines = () => f.lineIds.map((lineId) => ({ lineId, look: lineId === 's1' ? '3d' : 'text', frame: null, textHash: lineHash(text(lineId)) }));
  const baseShots = f.lineIds.map((lineId) => ({ lineId, look: lineId === 's1' ? '3d' : 'text', state: lineId === 's1' ? 'none' : 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null }));
  /** The 3D row of s1 when the line is decided to be `seconds` long. */
  const s1At = (seconds) => withThreeDStates(f.db, baseShots, { contentId: f.item.id, versionId: f.version.id, lines: lines().map((l) => (l.lineId === 's1' ? { ...l, seconds } : l)), minutesFor: () => null, scratchDir: scratch })
    .find((s) => s.lineId === 's1');
  return { ...f, root, scratch, made, voice, read, jobs, s1At };
}

test('lineTiming: the measured voice when it is this script\'s, else the script pace, else none', () => {
  const view = { seconds: 12, lines: [{ at: 0 }, { at: 4 }, { at: 9 }] };
  const measured = { measured: true, scenes: [{ start: 0, end: 4.5 }, { start: 4.5, end: 9 }, { start: 9, end: 12 }] };
  assert.deepEqual(lineTiming(view, measured, 0), { basis: 'measured', seconds: 4.5 });
  assert.deepEqual(lineTiming(view, { measured: false, scenes: [] }, 0), { basis: 'script_pace', seconds: 4 });
  assert.deepEqual(lineTiming(view, null, 2), { basis: 'script_pace', seconds: 3 });
  assert.deepEqual(lineTiming({ seconds: null, lines: [{ at: null }] }, null, 0), { basis: 'none', seconds: null });
});

test('shotSeconds: whole output frames at 30 fps and never under the 1 s minimum shot; the 15 s limit is checked on both sides', () => {
  assert.equal(shotSeconds(0.4), 1);
  assert.equal(shotSeconds(4.5), 4.5);
  assert.equal(shotSeconds(4.51), 4.5);
  assert.equal(shotSeconds(null), null);
  assert.equal(tooLongFor3d(15), false);
  assert.equal(tooLongFor3d(15.02), true);
});

test('a 3D preview as long as its line is fresh; within one frame is fresh; two frames off is stale', (t) => {
  const w = world(t);
  w.made(6);
  assert.deepEqual([w.s1At(6).state, w.s1At(6).fresh], ['ready', 'fresh']);
  assert.equal(w.s1At(6.02).fresh, 'fresh', 'one output frame of difference is allowed');
  assert.equal(w.s1At(6.07).fresh, 'stale', 'two frames off is out of date');
});

test('same words, longer voice: the old preview is kept and shown as stale, never made again by itself', (t) => {
  const w = world(t);
  w.made(6);
  const row = w.s1At(4.5);
  assert.equal(row.state, 'ready', 'Make the rest does not take a stale shot as not made: no render is spent by itself');
  assert.equal(row.fresh, 'stale');
  assert.ok(row.previewUrl, 'the last good preview is kept');
});

test('a line whose length is not known: the preview is unverified, never called fresh', (t) => {
  const w = world(t);
  w.made(6);
  assert.equal(w.s1At(null).fresh, 'unverified');
});

test('GET Make: unchanged words with the voice at 6 s then 4.5 s marks the 3D shot stale, writes no job, and says how each line is timed', async (t) => {
  const w = world(t);
  w.voice(6);
  w.made(6);
  const first = await w.read();
  assert.deepEqual(first.lines[0].timing, { basis: 'measured', seconds: 6 });
  assert.equal(first.shots.find((s) => s.lineId === 's1').fresh, 'fresh');
  w.voice(4.5); // a newer voice of the very same words
  const jobs = w.jobs();
  const second = await w.read();
  assert.deepEqual(second.lines[0].timing, { basis: 'measured', seconds: 4.5 });
  const s1 = second.shots.find((s) => s.lineId === 's1');
  assert.deepEqual([s1.state, s1.fresh], ['ready', 'stale']);
  assert.equal(w.jobs(), jobs, 'a read queues nothing');
});

test('the 15 s limit uses the same length as the board: a measured 16 s line is too long for 3D, a 15 s one is not', async (t) => {
  const long = world(t);
  long.voice(16);
  assert.equal((await long.read()).lines[0].long3d, true);
  const ok = world(t);
  ok.voice(15);
  assert.equal((await ok.read()).lines[0].long3d, false);
});

test('Make it again for a 3D line makes a shot as long as the line on the board (the measured voice), not the script pace', async (t) => {
  const w = world(t);
  w.voice(4.5);
  const view = looksView(w.ctx, w.item.id, { canWrite: true });
  const reply = await remakeShot(w.ctx, w.item.id, 's1', { look: '3d', versionId: w.version.id }, { checks: OK_CHECKS, deps: SIGNAL_DEPS });
  assert.equal(reply.status, 202, JSON.stringify(reply.data));
  const payload = JSON.parse(w.db.get("SELECT payload_json FROM jobs WHERE type = 'engine.reels'").payload_json);
  const spec = JSON.parse(fs.readFileSync(payload.specFile, 'utf8'));
  assert.equal(spec.duration, 4.5, `the measured 4.5 s, not the script pace of ${view.lines[1].at - view.lines[0].at} s`);
});
