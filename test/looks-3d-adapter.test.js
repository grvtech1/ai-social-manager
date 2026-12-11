// P1D D7: the 3D shot maker (src/looks/adapters/3d.js). A shot is a small engine.reels PREVIEW job for a one-line spec written
// into <reels folder>/_shots/<video>/<line>; its state is read from that job's row. No render runs here: the job rows are made
// by hand and the payload is judged by the engine job's own rules (prepare). Temp folders only.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, stableReelId } from '../src/jobs/engine-reels.js';
import { addEvent, claimNext, enqueue } from '../src/jobs/queue.js';
import { adapterFor, makesNow, shotStatus, startShot } from '../src/looks/shot-render.js';
import { lineHash } from '../src/looks/text-hash.js';
import { DISCLOSURE } from '../src/web/engine-reels-support.js';
import { setupScript } from './looks-make-helpers.js';

function world(t) {
  const f = setupScript();
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'shot-3d-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const root = path.join(base, 'reels');
  fs.mkdirSync(root);
  // The state of a shot reads only the jobs in <reels folder>/_shots: the folder is read from this setting, as the shot writer reads it.
  const before = process.env.ASM_REELS_PROJECTS_ROOT;
  process.env.ASM_REELS_PROJECTS_ROOT = root;
  t.after(() => {
    if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
    else process.env.ASM_REELS_PROJECTS_ROOT = before;
  });
  const text = f.pkg.scenes[0].narration;
  const shot = { contentId: f.item.id, versionId: f.version.id, lineId: 's1', look: '3d', textHash: lineHash(text) };
  return { ...f, base, root, text, shot, ctx: { ...f.ctx, reelsRoot: root }, specName: `${lineHash(text)}.spec.json` };
}
const rows = (db) => db.all("SELECT * FROM jobs WHERE type = 'engine.reels' ORDER BY created_at, id").map((r) => ({ ...r, payload: JSON.parse(r.payload_json) }));
const GOOD_RESULT = (w, row) => ({
  mode: 'preview', reelId: stableReelId(row.payload.projectDir, w.specName), previewFile: 'runs/range-0-180/preview.mp4', bytes: 1234, sha256: null, previewAudio: 'none',
  range: { f0: 0, f1: 180, frames: 180, start: 0, end: 6, fps: 30 }, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1.5, gpu: null,
});

test('3D has a shot maker: it is made by a job, it reads its look from the availability answer, and it keeps its history samples', () => {
  const a = adapterFor('3d');
  assert.equal(a.makes, true);
  assert.notEqual(a.instant, true);
  for (const fn of ['available', 'start', 'status', 'samples']) assert.equal(typeof a[fn], 'function', fn);
  assert.ok(makesNow().includes('3d'));
  assert.equal(a.available({ availability: { '3d': { available: true, reason: 'Ready.', fix: '' } } }).available, true);
  assert.equal(a.available({}).available, false);
});

test('start writes the one-line spec and queues ONE engine.reels preview job that the engine job itself accepts', (t) => {
  const w = world(t);
  const started = startShot(w.ctx, w.shot, { seconds: 6 });
  assert.equal(started.state, 'queued');
  assert.equal(started.runRef, started.job.id);
  const [row] = rows(w.db);
  assert.equal(row.id, started.job.id);
  const real = fs.realpathSync.native(w.root);
  const projectDir = path.join(real, '_shots', w.item.id, 's1');
  assert.deepEqual(row.payload, {
    projectDir, specFile: path.join(projectDir, w.specName), mode: 'preview', contentId: w.item.id, disclosureProfile: DISCLOSURE, range: { start: 0, end: 6 },
  });
  assert.equal(row.max_attempts, 6, 'the engine retries a busy engine or low memory, as for the engine routes');
  assert.ok(fs.existsSync(path.join(projectDir, w.specName)));
  assert.ok(fs.existsSync(path.join(projectDir, 'scenes', 'shot.js')));
  const checked = prepare({ payload: row.payload, settings: { engineReels: { enabled: true } }, reelsRoot: w.root, _tools: { reelEngineScratchDir: path.join(w.base, 'scratch') }, _env: {} });
  assert.equal(checked.mode, 'preview');
  assert.equal(checked.range.f1, 180, 'the range is the whole one-line reel on the frame grid');
});

test('the disclosure flags come from DISCLOSURE on the server, whatever the caller passes', (t) => {
  const w = world(t);
  startShot(w.ctx, w.shot, { seconds: 6, disclosureProfile: { aiTwin: true, animated: false }, mode: 'full', range: { start: 1, end: 2 } });
  const [row] = rows(w.db);
  assert.deepEqual(row.payload.disclosureProfile, DISCLOSURE);
  assert.equal(row.payload.mode, 'preview');
  assert.deepEqual(row.payload.range, { start: 0, end: 6 });
});

test('without a length the shot is as long as the words take to say (about); a line over the limit is refused with plain words and no job', (t) => {
  const w = world(t);
  startShot(w.ctx, w.shot);
  const [row] = rows(w.db);
  assert.ok(row.payload.range.end >= 1 && row.payload.range.end <= 15, String(row.payload.range.end));
  const long = world(t);
  assert.throws(() => startShot(long.ctx, long.shot, { seconds: 40 }), (e) => e.code === 'validation_failed' && /too long/.test(e.message));
  assert.equal(rows(long.db).length, 0);
});

test('a script that changed after the shot was asked for is refused: other words, another version, or a line that is gone', (t) => {
  const w = world(t);
  const refused = (shot) => assert.throws(() => startShot(w.ctx, shot, { seconds: 6 }), (e) => e.code === 'shot_obsolete' && e.status === 409);
  refused({ ...w.shot, textHash: lineHash('some other words') });
  refused({ ...w.shot, versionId: 'ver_old' });
  refused({ ...w.shot, lineId: 's99' });
  assert.equal(rows(w.db).length, 0);
});

test('an engine queue that is full is a wait, not a failure: no throw, no job, and the reason says what to do', (t) => {
  const w = world(t);
  for (let i = 0; i < 3; i += 1) enqueue(w.db, { type: 'engine.reels', payload: { projectDir: `p${i}`, specFile: `s${i}`, mode: 'preview' } });
  const started = startShot(w.ctx, w.shot, { seconds: 6 });
  assert.deepEqual([started.state, started.runRef, started.job], ['wait', null, null]);
  assert.match(started.wait.message, /3 reel jobs are already waiting or running/);
  assert.ok(started.wait.fix.length > 5);
  assert.doesNotMatch(JSON.stringify(started.wait), /[A-Za-z]:[\\/]/);
  assert.equal(rows(w.db).length, 3, 'nothing was queued');
  assert.ok(Object.isFrozen(started));
});

test('a shot that is already being made is not queued twice', (t) => {
  const w = world(t);
  const first = startShot(w.ctx, w.shot, { seconds: 6 });
  assert.throws(() => startShot(w.ctx, w.shot, { seconds: 6 }), (e) => e.code === 'shot_job_exists' && e.status === 409 && e.details.jobId === first.job.id);
  assert.equal(rows(w.db).length, 1);
});

test('status follows the job row: none, queued with its place, making with the engine percent, ready with its preview, failed with message and fix', (t) => {
  const w = world(t);
  assert.deepEqual(shotStatus(w.db, w.shot), { state: 'none', progress: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null });
  const other = enqueue(w.db, { type: 'engine.reels', payload: { projectDir: 'x', specFile: 'y', mode: 'preview', contentId: 'cnt_other' }, priority: 1, runAfter: new Date(Date.now() - 5000).toISOString() });
  const { job } = startShot(w.ctx, w.shot, { seconds: 6 });
  const queued = shotStatus(w.db, w.shot);
  assert.deepEqual([queued.state, queued.position], ['queued', 2]);
  assert.deepEqual(queued.ahead, [{ type: 'engine.reels', contentId: '', lineId: null }]);
  w.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", other.id);
  assert.equal(claimNext(w.db, 'w', 60_000).id, job.id);
  addEvent(w.db, job.id, 'info', 'Rendering', { progress: { done: 1, toRender: 4, percent: 25 } });
  const making = shotStatus(w.db, w.shot);
  assert.deepEqual([making.state, making.progress, making.position], ['making', 25, null]);
  const row = rows(w.db).find((r) => r.id === job.id);
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify(GOOD_RESULT(w, row)), job.id);
  const ready = shotStatus(w.db, w.shot);
  assert.deepEqual([ready.state, ready.previewUrl, ready.seconds], ['ready', `/api/engine-reels/preview/${job.id}`, 6]);
  assert.equal(ready.error, null);
  w.db.run("UPDATE jobs SET status = 'failed', result_json = NULL, last_error = ? WHERE id = ?", `Not enough free space on D: (300 MB free). See ${w.root}${path.sep}x.log`, job.id);
  const failed = shotStatus(w.db, w.shot);
  assert.equal(failed.state, 'failed');
  assert.match(failed.error.message, /Not enough free space/);
  assert.doesNotMatch(failed.error.message, /[A-Za-z]:[\\/]/);
  assert.ok(failed.error.fix.length > 5);
  assert.ok(Object.isFrozen(failed) && Object.isFrozen(failed.ahead) && Object.isFrozen(failed.error));
});

test('status: a paused job waits (it holds no place), a cancelled one is not a shot, a failed one without text still has plain words', (t) => {
  const w = world(t);
  const { job } = startShot(w.ctx, w.shot, { seconds: 6 });
  w.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", job.id);
  const paused = shotStatus(w.db, w.shot);
  assert.deepEqual([paused.state, paused.position], ['paused', null]);
  w.db.run("UPDATE jobs SET status = 'failed', last_error = NULL WHERE id = ?", job.id);
  assert.match(shotStatus(w.db, w.shot).error.message, /could not be made/);
  w.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", job.id);
  assert.equal(shotStatus(w.db, w.shot).state, 'none');
});

test('status ignores a job made for other words, another line or another video (a rewrite reuses line ids)', (t) => {
  const w = world(t);
  const { job } = startShot(w.ctx, w.shot, { seconds: 6 });
  assert.equal(shotStatus(w.db, { ...w.shot, textHash: lineHash('other words entirely') }).state, 'none');
  assert.equal(shotStatus(w.db, { ...w.shot, lineId: 's2' }).state, 'none');
  assert.equal(shotStatus(w.db, { ...w.shot, contentId: 'cnt_other' }).state, 'none');
  assert.equal(shotStatus(w.db, w.shot).state, 'queued');
  assert.equal(rows(w.db)[0].id, job.id);
});

test('a hand-made engine job for the same names outside the shots folder is not a shot', (t) => {
  const w = world(t);
  const real = fs.realpathSync.native(w.root);
  enqueue(w.db, { type: 'engine.reels', payload: { projectDir: path.join(real, 'someone', 's1'), specFile: path.join(real, 'someone', 's1', w.specName), mode: 'preview', contentId: w.item.id } });
  assert.equal(shotStatus(w.db, w.shot).state, 'none');
});

test('start with no reels folder set is refused in plain words and queues nothing', (t) => {
  const w = world(t);
  assert.throws(() => startShot({ ...w.ctx, reelsRoot: '' }, w.shot, { seconds: 6 }), (e) => e.code === 'validation_failed' && !/[A-Za-z]:[\\/]/.test(e.message));
  assert.equal(rows(w.db).length, 0);
});

test('samples: the finished engine previews of the history are the 3D samples', (t) => {
  const w = world(t);
  assert.deepEqual(adapterFor('3d').samples(w.db), []);
});
