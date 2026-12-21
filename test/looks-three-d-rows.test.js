// P1D D7 round 2: the Make screen shows a 3D line's real state (src/looks/three-d-rows.js: withThreeDStates). The state of a 3D shot is
// its engine.reels preview job, which shotsOf (shot.render rows only) cannot see, so this overlay puts the adapter's status on those lines.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stableReelId } from '../src/jobs/engine-reels.js';
import { addEvent, claimNext, enqueue } from '../src/jobs/queue.js';
import { makeState } from '../src/looks/make-state.js';
import { GONE } from '../src/looks/shot-rows.js';
import { setOwnerLook } from '../src/looks/service.js';
import { startShot } from '../src/looks/shot-render.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { lineHash } from '../src/looks/text-hash.js';
import { OK_CHECKS, SIGNAL_DEPS, setupScript } from './looks-make-helpers.js';
import { MASTER_FILE, plantSaved, real, tinyFile } from './looks-master-helpers.js';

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

// ---- S4a (C1, N5): the full-size shot on the Make screen's 3D line ---------------------------------------------------------------------------------
// Each 3D shot that already has its preview state gains two keys, added AFTER the early return of a line with no job (so the first test of this file, and
// the whole of the preview-only cases above, stay as they are):
//   master: { state, position, progress, bytes, error }   (state in the preview's words, plus 'saved'; 'none' while there is no master job)
//   saved:  the reader's { verdict, reason } for a master already saved to this line, or null
// The master rows are made by hand here (the preview's own spec, mode 'master', one attempt), so these tests do not depend on how start queues them.

/** The shot of a line, which must carry the master key (so a missing key reads as a failed assert, not as a TypeError). */
function masterLine(shots, lineId) {
  const shot = ofLine(shots, lineId);
  assert.ok(shot.master, 'the 3D line has no "master" key');
  return shot;
}
const MASTER_KEYS = ['bytes', 'error', 'jobId', 'position', 'progress', 'state'];

/** A master job on the spec of the preview `job`, queued by hand: the same payload with no range. */
function masterOf(w, preview) {
  const { range, ...payload } = JSON.parse(w.row(preview).payload_json);
  return enqueue(w.db, { type: 'engine.reels', payload: { ...payload, mode: 'master' }, maxAttempts: 1, priority: 1 });
}

/** The master job ends well the way the engine job writes it: the result in the row and the real tiny master in the scratch folder (unless `file` is false). */
async function finishMasterRow(w, job, { file = true } = {}) {
  const payload = JSON.parse(w.row(job).payload_json);
  const reelId = stableReelId(payload.projectDir, path.basename(payload.specFile));
  const target = path.join(w.scratch, reelId, ...MASTER_FILE.split('/'));
  let bytes = 0;
  if (file) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(await tinyFile('master'), target);
    bytes = fs.statSync(target).size;
  }
  const result = { mode: 'master', reelId, masterFile: MASTER_FILE, bytes, sha256: null, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null };
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify(result), job.id);
  return { target, bytes };
}

// The two keys are for the switch engineReels.shotPromotion only (review fix, HIGH 1): the tests of this block turn it on, the first test below turns it off.
const ON = Object.freeze({ engineReels: Object.freeze({ shotPromotion: true }) });

/** A 3D line whose preview is ready (file there), and its master job queued. `w.overlay` has the switch on unless a test says otherwise. */
function withMaster(t) {
  const w = world(t);
  const { job: preview } = w.begin();
  w.finish(preview);
  const plain = w.overlay;
  w.overlay = (over = {}) => plain({ settings: ON, ...over });
  return { w, preview, master: masterOf(w, preview) };
}
const seconds1 = (w) => w.lines.map((l) => (l.lineId === 's1' ? { ...l, seconds: 1 } : l));

/** The overlay read through a spy that records every SQL text it is given. */
function spied(w, { shots = w.baseShots, ...over } = {}) {
  const sql = [];
  const spy = new Proxy(w.db, {
    get: (target, prop) => (typeof target[prop] === 'function'
      ? (...args) => {
        if (typeof args[0] === 'string') sql.push(args[0]);
        return target[prop](...args);
      }
      : target[prop]),
  });
  const out = withThreeDStates(spy, shots, { contentId: w.item.id, versionId: w.version.id, lines: seconds1(w), minutesFor: () => null, scratchDir: w.scratch, ...over });
  return { out, sql };
}

// With the switch OFF (anything but exactly true) a 3D line has the keys it had, plus ONLY `saved` when the line has a saved shot (review fix, HIGH 1 + S4a fix 9):
// the screen reads "saved present, master absent" as the switch-off case and says so. `master` is never added while the switch is off.
const OFF = [undefined, {}, { engineReels: {} }, { engineReels: { shotPromotion: false } }, { engineReels: { shotPromotion: 'yes' } }, { engineReels: { shotPromotion: 1 } }];
const assetReads = (sql) => sql.filter((q) => /\bassets\b/i.test(q));

test('the switch is off, or not exactly true: a 3D line with a preview and a master job but NO saved shot has exactly its old keys; the saved shots are read once, because a preview exists', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  const oldKeys = [...Object.keys(w.baseShots[0]), 'fresh'].sort();
  for (const settings of OFF) {
    const { out, sql } = spied(w, { settings });
    const s1 = ofLine(out, 's1');
    assert.deepEqual(Object.keys(s1).sort(), oldKeys, JSON.stringify(settings));
    assert.equal(s1.state, 'ready', 'the preview is read as before');
    assert.equal(assetReads(sql).length, 1, `${JSON.stringify(settings)}: the saved shots are read once`);
  }
  const on = spied(w, { settings: ON });
  assert.ok(masterLine(on.out, 's1').master && 'saved' in ofLine(on.out, 's1'), 'with the switch on both keys are there (so the key check above could fail)');
  assert.equal(assetReads(on.sql).length, 1, 'and it is the same one read');
});

test('the switch is off: a 3D line WITH a saved shot gains `saved` (the reader\'s verdict) and still has no `master`; the saved shot may be of any words of the line', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  await plantSaved(t, w); // the words now
  const oldKeys = [...Object.keys(w.baseShots[0]), 'fresh'].sort();
  for (const settings of OFF) {
    const { out, sql } = spied(w, { settings, lines: seconds1(w) });
    const s1 = ofLine(out, 's1');
    assert.deepEqual(Object.keys(s1).sort(), [...oldKeys, 'saved'].sort(), JSON.stringify(settings));
    assert.equal('master' in s1, false, `${JSON.stringify(settings)}: no master key while the switch is off`);
    assert.deepEqual({ ...s1.saved }, { verdict: 'verified', reason: null });
    assert.ok(Object.isFrozen(s1) && Object.isFrozen(s1.saved));
    assert.equal(s1.state, 'ready', 'the preview is read as before');
    assert.equal(assetReads(sql).length, 1, 'one read');
  }
  await plantSaved(t, w, { textHash: lineHash('the words of an older script') }); // saved last: the newest shot of the line, but of other words
  const s1 = ofLine(spied(w, { settings: {}, lines: seconds1(w) }).out, 's1');
  assert.equal('master' in s1, false);
  assert.deepEqual({ ...s1.saved }, { verdict: 'verified', reason: null }, 'the shot of the words now is the one read, not the newest of other words');
});

test('P08 C5: a saved shot of a Paper route (his own drawing) is not the 3D line\x27s: the line says nothing about it, with the switch off or on', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  await plantSaved(t, w);
  w.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.shot.origin.route', 'riso-still') WHERE json_extract(meta_json, '$.shot.line.lineId') = 's1'");
  for (const settings of [{}, { engineReels: { shotPromotion: true } }]) {
    const s1 = ofLine(spied(w, { settings, lines: seconds1(w) }).out, 's1');
    assert.ok(!s1.saved, JSON.stringify(settings));
    assert.notEqual(s1.master?.state, 'saved', JSON.stringify(settings));
  }
});

test('the switch is off: a saved shot of OTHER words only is still `saved` (its own verdict: stale, wrong_text), and a saved shot of another line is not this line\'s', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  await plantSaved(t, w, { textHash: lineHash('the words of an older script') });
  await plantSaved(t, w, { lineId: 's2' });
  const s1 = ofLine(spied(w, { settings: { engineReels: { shotPromotion: false } }, lines: seconds1(w) }).out, 's1');
  assert.equal('master' in s1, false);
  assert.deepEqual([s1.saved.verdict, s1.saved.reason], ['stale', 'wrong_text']);
});

test('the switch is off: a line whose only saved shot belongs to ANOTHER line has exactly its old keys', real, async (t) => {
  const w = world(t);
  w.finish(w.begin().job);
  await plantSaved(t, w, { lineId: 's2' });
  const { out, sql } = spied(w, { settings: {}, lines: seconds1(w) });
  assert.deepEqual(Object.keys(ofLine(out, 's1')).sort(), [...Object.keys(w.baseShots[0]), 'fresh'].sort());
  assert.equal(assetReads(sql).length, 1, 'the saved shots are read once, because a preview exists');
});

test('the switch is off: of three 3D lines with a preview only the one with a saved shot gains `saved`; the saved shots are read ONCE for the video', real, async (t) => {
  const w = world(t);
  const ids = w.lineIds.slice(0, 3);
  w.finish(w.begin('s1').job);
  ids.slice(1).forEach((id) => w.finish(w.begin(id).job));
  await plantSaved(t, w, { lineId: ids[1] });
  const lines = w.lines.map((l) => (ids.includes(l.lineId) ? { ...l, look: '3d', seconds: 1 } : l));
  const shots = w.baseShots.map((s) => (ids.includes(s.lineId) ? { ...s, look: '3d', state: 'none' } : s));
  const sql = [];
  const spy = new Proxy(w.db, { get: (target, prop) => (typeof target[prop] === 'function' ? (...args) => { if (typeof args[0] === 'string') sql.push(args[0]); return target[prop](...args); } : target[prop]) });
  const out = withThreeDStates(spy, shots, { contentId: w.item.id, versionId: w.version.id, lines, minutesFor: () => null, scratchDir: w.scratch, settings: { engineReels: { shotPromotion: false } } });
  assert.deepEqual(ids.map((id) => ofLine(out, id).state), ['ready', 'ready', 'ready']);
  assert.deepEqual(ids.map((id) => 'saved' in ofLine(out, id)), [false, true, false], 'only the line with a saved shot');
  assert.deepEqual(ids.map((id) => 'master' in ofLine(out, id)), [false, false, false]);
  assert.equal(assetReads(sql).length, 1, 'the saved shots of the video are read once, not once for each line');
});

test('the switch is off: a 3D line with no preview, and a video with no 3D line, read no assets, whatever is saved', real, async (t) => {
  const w = world(t);
  await plantSaved(t, w); // a saved shot is there, but no line has a preview to carry it
  const noJob = spied(w, { settings: { engineReels: { shotPromotion: false } }, lines: seconds1(w) });
  assert.deepEqual(noJob.out, w.baseShots, 'the line stays as it was');
  assert.deepEqual(assetReads(noJob.sql), [], 'a 3D line with no preview: no assets query');
  const noThreeD = spied(w, { settings: {}, shots: w.baseShots.map((s) => ({ ...s, look: 'text' })) });
  assert.deepEqual(assetReads(noThreeD.sql), [], 'no 3D line: no assets query');
});

test('the switch is off: a preview made for other words of the line is no preview of the line, so no assets are read and the saved shot is not shown', real, async (t) => {
  const { w } = withMaster(t); // a ready preview of the words now
  await plantSaved(t, w);
  const lines = w.lines.map((l) => (l.lineId === 's1' ? { ...l, textHash: lineHash('the words of a newer script'), seconds: 1 } : l)); // the line was rewritten since
  const { out, sql } = spied(w, { settings: {}, lines });
  assert.equal('saved' in ofLine(out, 's1'), false);
  assert.deepEqual(assetReads(sql), []);
});

test('a master that is queued: the line keeps its ready preview and gains master.state "queued" with its place; nothing else of the master is set', (t) => {
  const { w, master } = withMaster(t);
  const s1 = masterLine(w.overlay(), 's1');
  assert.equal(s1.state, 'ready', 'the preview is read as before');
  assert.deepEqual(Object.keys(s1.master).sort(), MASTER_KEYS);
  assert.deepEqual({ ...s1.master }, { state: 'queued', position: 1, progress: null, bytes: null, error: null, jobId: master.id });
  assert.equal(s1.saved, null);
  assert.ok(Object.isFrozen(s1.master));
});

test('a master that is running: master.state "making" with the engine percent and no place; paused: "paused"', (t) => {
  const { w, master } = withMaster(t);
  assert.equal(claimNext(w.db, 'w', 60_000).id, master.id);
  addEvent(w.db, master.id, 'info', 'Rendering', { progress: { done: 1, toRender: 4, percent: 40 } });
  const s1 = masterLine(w.overlay(), 's1');
  assert.deepEqual([s1.master.state, s1.master.progress, s1.master.position], ['making', 40, null]);
  assert.equal(s1.state, 'ready', 'the preview did not change');
  w.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", master.id);
  assert.deepEqual([masterLine(w.overlay(), 's1').master.state, masterLine(w.overlay(), 's1').master.position], ['paused', null]);
});

test('a master that succeeded: master.state "ready" with its bytes and no preview address (the preview address is the preview\'s)', real, async (t) => {
  const { w, preview, master } = withMaster(t);
  const { bytes } = await finishMasterRow(w, master);
  const s1 = masterLine(w.overlay(), 's1');
  assert.deepEqual({ ...s1.master }, { state: 'ready', position: null, progress: null, bytes, error: null, jobId: master.id });
  assert.ok(bytes > 1000);
  assert.deepEqual([s1.state, s1.previewUrl], ['ready', `/api/engine-reels/preview/${preview.id}`], 'the preview keeps its own address');
  assert.doesNotMatch(JSON.stringify(s1.master), /preview|[A-Za-z]:[\\/]/);
});

test('a master that succeeded but whose file is gone from the scratch folder: master.state "gone" with the plain words, no path', real, async (t) => {
  const { w, master } = withMaster(t);
  const { target } = await finishMasterRow(w, master);
  assert.equal(masterLine(w.overlay(), 's1').master.state, 'ready');
  fs.rmSync(target);
  const s1 = masterLine(w.overlay(), 's1');
  assert.deepEqual([s1.master.state, s1.master.bytes], ['gone', null]);
  assert.deepEqual(s1.master.error, GONE);
  assert.equal(s1.state, 'ready', 'the preview is still there');
});

test('a master that failed: master.state "failed" with a plain message and a fix, no path; the preview is not "failed" for it', (t) => {
  const { w, master } = withMaster(t);
  w.db.run("UPDATE jobs SET status = 'failed', last_error = ? WHERE id = ?", `Not enough free space on D:. See ${w.root}${path.sep}x.log`, master.id);
  const s1 = masterLine(w.overlay(), 's1');
  assert.equal(s1.master.state, 'failed');
  assert.match(s1.master.error.message, /Not enough free space/);
  assert.doesNotMatch(s1.master.error.message, /[A-Za-z]:[\\/]/);
  assert.ok(s1.master.error.fix.length > 5);
  assert.equal(s1.state, 'ready');
  assert.equal(s1.error, null);
});

test('master.jobId is the id of the master job the state comes from, in every state, and null when the line has no master job (S4a fix 10)', real, async (t) => {
  const { w, preview, master } = withMaster(t);
  const idNow = () => masterLine(w.overlay(), 's1').master.jobId;
  assert.equal(idNow(), master.id, 'queued');
  assert.notEqual(idNow(), preview.id, 'never the preview job');
  claimNext(w.db, 'w', 60_000);
  assert.equal(idNow(), master.id, 'making');
  w.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", master.id);
  assert.equal(idNow(), master.id, 'paused');
  w.db.run("UPDATE jobs SET status = 'failed', last_error = 'The engine stopped.' WHERE id = ?", master.id);
  assert.equal(idNow(), master.id, 'failed');
  const { target } = await finishMasterRow(w, master);
  assert.equal(idNow(), master.id, 'ready');
  fs.rmSync(target);
  assert.equal(masterLine(w.overlay(), 's1').master.state, 'gone');
  assert.equal(idNow(), master.id, 'gone');
  w.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", master.id);
  const none = masterLine(w.overlay(), 's1').master;
  assert.deepEqual([none.state, none.jobId], ['none', null], 'no master job (a cancelled one is not one)');
});

test('master.jobId is the job\'s id also when a saved shot of the words now makes master.state "saved"; with the switch off there is no master key at all (S4a fix 10)', real, async (t) => {
  const { w, master } = withMaster(t);
  await plantSaved(t, w);
  const s1 = masterLine(w.overlay({ lines: seconds1(w) }), 's1');
  assert.deepEqual([s1.master.state, s1.master.jobId], ['saved', master.id]);
  assert.equal('master' in ofLine(w.overlay({ lines: seconds1(w), settings: {} }), 's1'), false);
});

test('a failed master\'s error is { message, fix } and the job row keeps no error code, so none is sent (S4a fix 10: the code is lost in queue.fail, which stores message + hint only)', (t) => {
  const { w, master } = withMaster(t);
  w.db.run("UPDATE jobs SET status = 'failed', last_error = ? WHERE id = ?", 'Not enough free memory to render (900 MB free, needs 2000 MB). Close other programs. — Close other programs to free memory.', master.id);
  const s1 = masterLine(w.overlay(), 's1');
  assert.deepEqual(Object.keys(s1.master.error).sort(), ['fix', 'message']);
  assert.equal(s1.master.jobId, master.id);
});

test('a 3D line with a preview and no master job has master.state "none" and saved null; a Text card line has neither key', (t) => {
  const w = world(t);
  const { job } = w.begin();
  w.finish(job);
  const out = w.overlay({ settings: ON }); // the switch is on (review fix, HIGH 1)
  const s1 = masterLine(out, 's1');
  assert.deepEqual({ ...s1.master }, { state: 'none', position: null, progress: null, bytes: null, error: null, jobId: null });
  assert.equal(s1.saved, null);
  assert.deepEqual(Object.keys(ofLine(out, 's2')).sort(), Object.keys(w.baseShots.find((s) => s.lineId === 's2')).sort(), 'a line that is not 3D is returned as it was');
});

test('a failed preview and a ready master are read on their own: state "failed", master.state "ready"', real, async (t) => {
  const { w, preview, master } = withMaster(t);
  await finishMasterRow(w, master);
  w.db.run("UPDATE jobs SET status = 'failed', result_json = NULL, last_error = 'The engine stopped.' WHERE id = ?", preview.id);
  const s1 = masterLine(w.overlay(), 's1');
  assert.equal(s1.state, 'failed');
  assert.equal(s1.master.state, 'ready');
});

test('a promoted master: master.state "saved" and saved is the reader\'s verdict, "verified", with no reason', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  await plantSaved(t, w);
  const s1 = masterLine(w.overlay({ lines: seconds1(w) }), 's1');
  assert.equal(s1.master.state, 'saved');
  assert.deepEqual([s1.saved.verdict, s1.saved.reason], ['verified', null]);
  assert.ok(Object.isFrozen(s1.saved));
});

test('a saved master whose file is no longer in the uploads folder is read by the reader as gone(file_missing)', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  const planted = await plantSaved(t, w);
  fs.rmSync(planted.file);
  const s1 = masterLine(w.overlay({ lines: seconds1(w) }), 's1');
  assert.deepEqual([s1.saved.verdict, s1.saved.reason], ['gone', 'file_missing']);
});

test('a saved master of other words of the line is read as wrong_text (the saved shot is matched to its line, the words are judged by the reader)', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  await plantSaved(t, w, { textHash: lineHash('the words of an older script') });
  const s1 = masterLine(w.overlay({ lines: seconds1(w) }), 's1');
  assert.equal(s1.saved.reason, 'wrong_text');
});

test('a saved shot of OTHER words does not make master.state "saved": the master of the words now is "queued", and saved keeps the old shot\'s verdict (stale, wrong_text) (review fix, MEDIUM 3)', real, async (t) => {
  const { w } = withMaster(t); // the preview and the queued master are of the words the line has now
  await plantSaved(t, w, { textHash: lineHash('the words of an older script') });
  const s1 = masterLine(w.overlay({ lines: seconds1(w) }), 's1');
  assert.equal(s1.master.state, 'queued', 'the job of the words now, not the saved shot of the old words');
  assert.deepEqual([s1.saved.verdict, s1.saved.reason], ['stale', 'wrong_text']);
});

test('a saved shot of the words now wins over an older saved shot of other words, and over the master job: master.state "saved"', real, async (t) => {
  const { w } = withMaster(t);
  await plantSaved(t, w); // the words now
  await plantSaved(t, w, { textHash: lineHash('the words of an older script') }); // saved last: the newest row of the line
  const s1 = masterLine(w.overlay({ lines: seconds1(w) }), 's1');
  assert.equal(s1.master.state, 'saved');
  assert.deepEqual([s1.saved.verdict, s1.saved.reason], ['verified', null]);
});

test('a saved master of another video, or of another line, is not this line\'s', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  await plantSaved(t, w, { lineId: 's2' });
  const s1 = masterLine(w.overlay({ lines: seconds1(w) }), 's1');
  assert.equal(s1.saved, null, 'the saved shot of line s2 is not read for s1');
  assert.notEqual(s1.master.state, 'saved');
});

test('guard (green before and after): one read still asks for the 3D jobs of the video and the queue ONCE when masters are in the list', (t) => {
  const w = world(t);
  const ids = w.lineIds.slice(0, 3);
  const jobs = ids.map((id) => w.begin(id).job);
  jobs.forEach((job) => w.finish(job));
  masterOf(w, jobs[0]);
  masterOf(w, jobs[1]);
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
  const out = withThreeDStates(spy, shots, { contentId: w.item.id, versionId: w.version.id, lines, minutesFor: () => null, scratchDir: w.scratch, settings: ON });
  assert.deepEqual(ids.map((id) => ofLine(out, id).state), ['ready', 'ready', 'ready']);
  const count = (re) => sql.filter((q) => re.test(q)).length;
  assert.equal(count(/ORDER BY created_at DESC/), 1, 'the 3D jobs of the video');
  assert.equal(count(/status = 'queued' AND run_after/), 1, 'the queue');
});

test('the answer stays frozen with the new keys: the line, its master and its saved verdict', real, async (t) => {
  const { w, master } = withMaster(t);
  await finishMasterRow(w, master);
  await plantSaved(t, w);
  const out = w.overlay({ lines: seconds1(w) });
  assert.ok(out.filter((s) => s.look === '3d').every((s) => Object.isFrozen(s) && Object.isFrozen(s.ahead)), 'a 3D line is frozen (a line that is not 3D is given back as it came)');
  const s1 = masterLine(out, 's1');
  assert.ok(Object.isFrozen(s1.master) && Object.isFrozen(s1.saved));
});
