// P1D D7 round 2: the Make screen shows a 3D line's real state (src/looks/three-d-rows.js: withThreeDStates). The state of a 3D shot is
// its engine.reels preview job, which shotsOf (shot.render rows only) cannot see, so this overlay puts the adapter's status on those lines.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stableReelId } from '../src/jobs/engine-reels.js';
import { addEvent, claimNext } from '../src/jobs/queue.js';
import { makeState } from '../src/looks/make-state.js';
import { GONE } from '../src/looks/shot-rows.js';
import { setOwnerLook } from '../src/looks/service.js';
import { startShot } from '../src/looks/shot-render.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { lineHash } from '../src/looks/text-hash.js';
import { OK_CHECKS, SIGNAL_DEPS, setupScript } from './looks-make-helpers.js';

function world(t) {
  const f = setupScript();
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'rows-3d-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const root = path.join(base, 'reels');
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(root);
  fs.mkdirSync(scratch);
  // The jobs of a video are the ones in <reels folder>/_shots: that folder is read from this setting, as the shot writer reads it.
  const before = process.env.ASM_REELS_PROJECTS_ROOT;
  process.env.ASM_REELS_PROJECTS_ROOT = root;
  t.after(() => {
    if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
    else process.env.ASM_REELS_PROJECTS_ROOT = before;
  });
  const text = (id) => f.pkg.scenes.find((s) => s.id === id).narration;
  const lines = f.lineIds.map((lineId) => ({ lineId, look: lineId === 's1' ? '3d' : 'text', frame: null, textHash: lineHash(text(lineId)) }));
  const shot = (lineId) => ({ contentId: f.item.id, versionId: f.version.id, lineId, look: '3d', textHash: lineHash(text(lineId)) });
  const begin = (lineId = 's1') => startShot({ ...f.ctx, reelsRoot: root }, shot(lineId), { seconds: 6 });
  const baseShots = lines.map((l) => ({ lineId: l.lineId, look: l.look, state: l.look === 'text' ? 'ready' : 'none', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null }));
  const overlay = (over = {}) => withThreeDStates(f.db, baseShots, { contentId: f.item.id, versionId: f.version.id, lines, minutesFor: () => null, scratchDir: scratch, ...over });
  const row = (job) => f.db.get('SELECT * FROM jobs WHERE id = ?', job.id);
  /** Finishes the job the way the engine does: its result in the row, and (unless `file` is false) the preview file in the scratch folder. */
  const finish = (job, { file = true, bytes = 10 } = {}) => {
    const payload = JSON.parse(row(job).payload_json);
    const result = {
      mode: 'preview', reelId: stableReelId(payload.projectDir, path.basename(payload.specFile)), previewFile: 'runs/range-0-180/preview.mp4', bytes, sha256: null, previewAudio: 'none',
      range: { f0: 0, f1: 180, frames: 180, start: 0, end: 6, fps: 30 }, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null,
    };
    f.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify(result), job.id);
    const target = path.join(scratch, result.reelId, ...result.previewFile.split('/'));
    if (file) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.alloc(Math.max(0, bytes - 8))]).subarray(0, bytes));
    }
    return target;
  };
  return { ...f, root, scratch, lines, baseShots, overlay, begin, row, text, finish };
}
const ofLine = (shots, lineId) => shots.find((s) => s.lineId === lineId);

test('a 3D line with no job yet stays as it was; every other line is returned as it was', (t) => {
  const w = world(t);
  const out = w.overlay();
  assert.deepEqual(out, w.baseShots);
  assert.equal(ofLine(out, 's1').state, 'none');
});

test('queued: the line says queued with its place in the queue', (t) => {
  const w = world(t);
  w.begin();
  const s1 = ofLine(w.overlay(), 's1');
  assert.deepEqual([s1.state, s1.position, s1.ahead], ['queued', 1, []]);
  assert.equal(ofLine(w.overlay(), 's2').state, 'ready', 'a Text card line is not touched');
});

test('making: the line says making with the engine percent and the minutes left from history', (t) => {
  const w = world(t);
  const { job } = w.begin();
  assert.equal(claimNext(w.db, 'w', 60_000).id, job.id);
  addEvent(w.db, job.id, 'info', 'Rendering', { progress: { done: 1, toRender: 4, percent: 40 } });
  const s1 = ofLine(w.overlay({ minutesFor: (look, lineId) => (look === '3d' && lineId === 's1' ? 2 : null) }), 's1');
  assert.deepEqual([s1.state, s1.progress, s1.minutesLeft, s1.position], ['making', 40, 2, null]);
});

test('paused: the line says paused and holds no place', (t) => {
  const w = world(t);
  const { job } = w.begin();
  w.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", job.id);
  const s1 = ofLine(w.overlay(), 's1');
  assert.deepEqual([s1.state, s1.position], ['paused', null]);
});

test('ready: the line carries the preview address and its seconds', (t) => {
  const w = world(t);
  const { job } = w.begin();
  w.finish(job);
  const s1 = ofLine(w.overlay(), 's1');
  assert.deepEqual([s1.state, s1.previewUrl, s1.seconds], ['ready', `/api/engine-reels/preview/${job.id}`, 6]);
});

test('ready but the preview file is gone (the drive is unplugged or the scratch folder was cleaned): the line says gone, with the plain message', (t) => {
  const w = world(t);
  const { job } = w.begin();
  const file = w.finish(job);
  assert.equal(ofLine(w.overlay(), 's1').state, 'ready');
  fs.rmSync(file);
  const s1 = ofLine(w.overlay(), 's1');
  assert.deepEqual([s1.state, s1.previewUrl, s1.seconds], ['gone', null, null]);
  assert.deepEqual(s1.error, GONE);
  assert.doesNotMatch(JSON.stringify(s1), /[A-Za-z]:[\\/]/);
});

test('the whole scratch folder missing is gone too, and a file that is not what the job made is gone (size, or not a movie)', (t) => {
  const w = world(t);
  const { job } = w.begin();
  const file = w.finish(job);
  fs.writeFileSync(file, Buffer.alloc(10));
  assert.equal(ofLine(w.overlay(), 's1').state, 'gone', 'ten bytes that are not a movie');
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.alloc(30)]));
  assert.equal(ofLine(w.overlay(), 's1').state, 'gone', 'a movie of another size than the job made');
  assert.equal(ofLine(w.overlay({ scratchDir: path.join(w.scratch, 'nowhere') }), 's1').state, 'gone');
});

test('with no scratch folder given it is the one the preview route uses (the engine settings), and a setting that cannot be read does not claim "gone"', (t) => {
  const w = world(t);
  const { job } = w.begin();
  const file = w.finish(job);
  const before = process.env.REEL_SCRATCH;
  process.env.REEL_SCRATCH = w.scratch;
  t.after(() => {
    if (before === undefined) delete process.env.REEL_SCRATCH;
    else process.env.REEL_SCRATCH = before;
  });
  const settings = { engineReels: {} };
  assert.equal(ofLine(w.overlay({ scratchDir: undefined, settings }), 's1').state, 'ready');
  fs.rmSync(file);
  assert.equal(ofLine(w.overlay({ scratchDir: undefined, settings }), 's1').state, 'gone');
  assert.equal(ofLine(w.overlay({ scratchDir: undefined, settings: { engineReels: { enabled: 'yes' } } }), 's1').state, 'ready', 'cannot check, so nothing is said about the file');
});

test('one read asks for the 3D jobs and the queue once, however many 3D lines there are, and opens a job in full only when it runs or has finished', (t) => {
  const w = world(t);
  const ids = w.lineIds.slice(0, 3);
  const jobs = ids.map((id) => w.begin(id).job);
  assert.equal(claimNext(w.db, 'w', 60_000).id, jobs[0].id);
  w.finish(jobs[2]);
  const lines = w.lines.map((l) => (ids.includes(l.lineId) ? { ...l, look: '3d' } : l));
  const shots = w.baseShots.map((s) => (ids.includes(s.lineId) ? { ...s, look: '3d', state: 'none' } : s));
  const sql = [];
  const spy = new Proxy(w.db, {
    get: (target, prop) => (typeof target[prop] === 'function'
      ? (...args) => {
        if (typeof args[0] === 'string') sql.push(args[0]);
        return target[prop](...args);
      }
      : target[prop]),
  });
  const out = withThreeDStates(spy, shots, { contentId: w.item.id, versionId: w.version.id, lines, minutesFor: () => null, scratchDir: w.scratch });
  assert.deepEqual(ids.map((id) => ofLine(out, id).state), ['making', 'queued', 'ready']);
  const count = (re) => sql.filter((q) => re.test(q)).length;
  assert.equal(count(/ORDER BY created_at DESC/), 1, 'the 3D jobs of the video');
  assert.equal(count(/status = 'queued' AND run_after/), 1, 'the queue');
  assert.equal(count(/FROM job_events/), 2, 'the running job and the finished one, not the one that waits');
});

test('failed: the line carries a plain message and a fix, with no path', (t) => {
  const w = world(t);
  const { job } = w.begin();
  w.db.run("UPDATE jobs SET status = 'failed', last_error = ? WHERE id = ?", `Not enough free space on D:. See ${w.root}${path.sep}x.log`, job.id);
  const s1 = ofLine(w.overlay(), 's1');
  assert.equal(s1.state, 'failed');
  assert.match(s1.error.message, /Not enough free space/);
  assert.doesNotMatch(s1.error.message, /[A-Za-z]:[\\/]/);
  assert.ok(s1.error.fix.length > 5);
});

test('a job made for other words of the line is not this shot (a rewrite reuses line ids)', (t) => {
  const w = world(t);
  w.begin();
  const lines = w.lines.map((l) => (l.lineId === 's1' ? { ...l, textHash: lineHash('completely other words') } : l));
  assert.equal(ofLine(w.overlay({ lines }), 's1').state, 'none');
});

test('the answer is new and frozen, and the shots it was given are left alone', (t) => {
  const w = world(t);
  w.begin();
  const given = Object.freeze(w.baseShots.map((s) => Object.freeze({ ...s, ahead: Object.freeze([...s.ahead]) })));
  const before = JSON.stringify(given);
  const out = withThreeDStates(w.db, given, { contentId: w.item.id, versionId: w.version.id, lines: w.lines, minutesFor: () => null });
  assert.notEqual(out, given);
  assert.equal(JSON.stringify(given), before);
  assert.ok(Object.isFrozen(out) && out.every((s) => Object.isFrozen(s) && Object.isFrozen(s.ahead)));
});

test('the Make screen read (makeState) shows the real state of a 3D line', async (t) => {
  const w = world(t);
  setOwnerLook(w.ctx, w.item.id, 's1', { look: '3d', rev: 0 });
  const before = await makeState(w.ctx, w.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  assert.equal(ofLine(before.shots, 's1').state, 'none');
  w.begin();
  const after = await makeState(w.ctx, w.item.id, { canWrite: true, checks: OK_CHECKS, deps: SIGNAL_DEPS });
  const s1 = ofLine(after.shots, 's1');
  assert.deepEqual([s1.state, s1.position], ['queued', 1]);
  assert.deepEqual(after.queue, { running: 0, waiting: 1 });
});
