// P06 S4a (C1), server side: saving a finished full-size shot to one line. The writer is src/looks/shot-promote.js (promoteShot); the two routes
// POST /api/content/:id/shots/:lineId/master and .../promote sit behind the switch engineReels.shotPromotion (default off).
// The engine is not run: the master job rows are made by hand (looks-master-helpers.js) with a tiny REAL master (1080x1920, 30 fps, 1 s, no sound)
// in the engine's scratch folder; the writer, the database, the uploads folder and the reader of S1 are real. The data folder is the test's own.
// Assumptions of this file (S4a hand-back lists them for the lead to freeze):
//   promoteShot(ctx, contentId, lineId, { versionId, jobId }, { capMs }?) -> { assetId, state: 'saved', next: 'Run checks again' }; ctx = the route's ctx
//   ({ db, settings, dataDir, secrets, log } + reelsRoot); the scratch folder is the engine's (settings / REEL_SCRATCH), the uploads folder is paths.uploads.
//   Codes that the plan names are asserted by code; a refusal the plan does not name is asserted as "an AppError, 4xx, and nothing visible".
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { addVersion } from '../src/content/store.js';
import { paths } from '../src/config.js';
import { AppError } from '../src/core/errors.js';
import { newId, nowIso, sha256, sha256File } from '../src/core/util.js';
import { probe } from '../src/media/ffmpeg.js';
import { opKeyOf, probeFacts, readShot } from '../src/looks/shot-manifest.js';
import { fail } from '../src/web/http.js';
import { approvalState, approveAndSchedule } from './looks-make-helpers.js';
import {
  addedUploads, callRoute, finishMaster, finishPreview, queueShotJob, real, routesOf, setLook, spyTx, tinyFile, uploadNames, watchFs, world3d,
} from './looks-master-helpers.js';

const load = () => import('../src/looks/shot-promote.js'); // loaded inside each test so a missing module fails that test, by name
const OFF = { message: 'Saving 3D shots is switched off.', hint: 'Turn it on in Settings, Reel engine.' };

const rowsOf = (db, contentId) => db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'ai_video' AND json_extract(meta_json, '$.shot') IS NOT NULL ORDER BY created_at, rowid", contentId);
const versionsOf = (db, id) => db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n;
const insideUploads = (file) => path.resolve(file).toLowerCase().startsWith(path.resolve(paths.uploads).toLowerCase());

/** A video whose line s1 is a 3D line with a succeeded master job (and its tiny real master in the scratch folder); `promote` calls the writer. */
async function ready(t, { promotion = true, mutate } = {}) {
  const w = world3d(t, { promotion, mutate });
  setLook(w, 's1', '3d');
  const entry = queueShotJob(w, { mode: 'master', seconds: 1 });
  const master = await finishMaster(w, entry);
  const body = { versionId: w.version.id, jobId: entry.job.id };
  const promote = async (over = {}, opts = {}) => (await load()).promoteShot(w.ctx, w.item.id, 's1', { ...body, ...over }, opts);
  return { ...w, entry, master, body, promote, snap: () => ({ uploads: uploadNames(), state: approvalState(w.db, w.item.id) }) };
}

const refused = async (promise) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err instanceof AppError, `expected an AppError, got ${err}`);
  return err;
};

/** A refusal leaves nothing: no row, no file and no .part in the uploads folder, no version, the approval and the jobs as they were. */
function assertNothingVisible(f, before, why) {
  assert.equal(rowsOf(f.db, f.item.id).length, 0, `${why}: no row`);
  assert.deepEqual(addedUploads(before.uploads), [], `${why}: no file and no .part in the uploads folder`);
  assert.equal(approvalState(f.db, f.item.id), before.state, `${why}: no version, the approval and the jobs as they were`);
}

async function filesFacts(file) {
  return { where: 'ok', bytes: fs.statSync(file).size, sha256: await sha256File(file), ...probeFacts(await probe(file)) };
}

// ---- the save ----

test('promote: one ai_video row of this video holds the manifest; the file is <id>.mp4 in the uploads folder; the answer says saved', real, async (t) => {
  const f = await ready(t);
  const before = f.snap();
  const answer = await f.promote();
  assert.deepEqual(Object.keys(answer).sort(), ['assetId', 'next', 'state']);
  assert.deepEqual([answer.state, answer.next], ['saved', 'Run checks again']);
  const [row] = rowsOf(f.db, f.item.id);
  assert.equal(row.id, answer.assetId);
  assert.deepEqual([row.kind, row.origin, row.content_id], ['ai_video', 'generated', f.item.id]);
  assert.equal(row.path, path.join(paths.uploads, `${row.id}.mp4`));
  assert.deepEqual(addedUploads(before.uploads), [`${row.id}.mp4`], 'exactly one new file, no .part left');
  assert.equal(await sha256File(row.path), f.master.sha256, 'the copy is the master, byte for byte');
  assert.equal(row.sha256, f.master.sha256);
  const shot = JSON.parse(row.meta_json).shot;
  const textHash = f.shot('s1').textHash;
  assert.equal(shot.schema, 'aipop.shot/1');
  assert.equal(shot.opKey, opKeyOf({ contentId: f.item.id, versionId: f.version.id, lineId: 's1', textHash, masterSha256: f.master.sha256 }));
  assert.match(shot.payloadDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual({ contentId: shot.line.contentId, versionId: shot.line.versionId, lineId: shot.line.lineId, textHash: shot.line.textHash }, { contentId: f.item.id, versionId: f.version.id, lineId: 's1', textHash });
  assert.ok(Number.isFinite(shot.line.secondsWanted) && shot.line.secondsWanted > 0);
  assert.deepEqual({ sha256: shot.master.sha256, bytes: shot.master.bytes, fps: shot.master.fps, width: shot.master.width, height: shot.master.height, firstPts: shot.master.firstPts, hasAudio: shot.master.hasAudio },
    { sha256: f.master.sha256, bytes: f.master.bytes, fps: 30, width: 1080, height: 1920, firstPts: 0, hasAudio: false });
  assert.deepEqual({ route: shot.origin.route, mode: shot.origin.mode, reelId: shot.origin.reelId, sourceJobId: shot.origin.sourceJobId }, { route: '3d-kit', mode: 'master', reelId: f.entry.reelId, sourceJobId: f.entry.job.id });
  assert.deepEqual({ origin: shot.rights.origin, usageRights: shot.rights.usageRights, illustrative: shot.rights.illustrative }, { origin: 'generated', usageRights: 'owned', illustrative: true });
  assert.ok(Array.isArray(shot.events));
  // the reader of S1 accepts what the writer wrote, judged against the saved file itself
  assert.deepEqual(readShot(shot, { contentId: f.item.id, textHash, secondsWanted: shot.line.secondsWanted, file: await filesFacts(row.path) }), { verdict: 'verified', reason: null });
});

test('promote adds no version, takes no approval back and queues no job (it is not Apply)', real, async (t) => {
  const f = await ready(t);
  approveAndSchedule(f);
  const before = approvalState(f.db, f.item.id);
  const versions = versionsOf(f.db, f.item.id);
  await f.promote();
  assert.equal(approvalState(f.db, f.item.id), before, 'the approval, the post, the versions and the jobs are as they were');
  assert.equal(versionsOf(f.db, f.item.id), versions);
  assert.equal(f.db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', f.item.id).v, f.version.id);
});

test('promote twice: one row, one file, one id; the second copy is removed', real, async (t) => {
  const f = await ready(t);
  const before = f.snap();
  const first = await f.promote();
  const second = await f.promote();
  assert.equal(second.assetId, first.assetId);
  assert.equal(rowsOf(f.db, f.item.id).length, 1);
  assert.deepEqual(addedUploads(before.uploads), [`${first.assetId}.mp4`]);
});

test('two promotes at once are one logical save: the same id for both, one row, one file, no .part', real, async (t) => {
  const f = await ready(t);
  const before = f.snap();
  const [a, b] = await Promise.all([f.promote(), f.promote()]);
  assert.equal(a.assetId, b.assetId);
  assert.equal(rowsOf(f.db, f.item.id).length, 1);
  assert.deepEqual(addedUploads(before.uploads), [`${a.assetId}.mp4`]);
});

test('the same opKey with another payload is 409 promotion_conflict: no second row, and the new copy is removed', real, async (t) => {
  const f = await ready(t);
  const first = await f.promote();
  const [row] = rowsOf(f.db, f.item.id);
  const meta = JSON.parse(row.meta_json);
  meta.shot.payloadDigest = 'f'.repeat(64); // what an earlier save of this opKey would have kept, if the payload had been different
  f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify(meta), first.assetId);
  const uploads = uploadNames();
  const err = await refused(f.promote());
  assert.deepEqual([err.code, err.status], ['promotion_conflict', 409]);
  assert.equal(rowsOf(f.db, f.item.id).length, 1);
  assert.deepEqual(addedUploads(uploads), []);
});

// ---- review fix (HIGH 2): the same save again, when the saved file is gone or the wrong size ----

/** The reader's verdict on the row as it is now: the file at its path, judged against the manifest and the line as they are. */
async function verdictOf(f, assetId) {
  const [row] = rowsOf(f.db, f.item.id);
  assert.equal(row.id, assetId);
  const shot = JSON.parse(row.meta_json).shot;
  return readShot(shot, { contentId: f.item.id, textHash: f.shot('s1').textHash, secondsWanted: shot.line.secondsWanted, file: await filesFacts(row.path) });
}

test('promote again after its file was deleted from the uploads folder: the same asset, its path is a file again (the new copy), the reader says verified, one file, no .part', real, async (t) => {
  const f = await ready(t);
  const uploads0 = uploadNames();
  const first = await f.promote();
  const [saved] = rowsOf(f.db, f.item.id);
  fs.rmSync(saved.path);
  const again = await f.promote();
  assert.equal(again.assetId, first.assetId, 'the same asset');
  const [row] = rowsOf(f.db, f.item.id);
  assert.equal(rowsOf(f.db, f.item.id).length, 1, 'one row');
  assert.notEqual(row.path, saved.path, 'it points to the new copy');
  assert.ok(insideUploads(row.path) && fs.existsSync(row.path), 'the new copy is a file in the uploads folder');
  assert.equal(row.sha256, f.master.sha256);
  assert.deepEqual(await verdictOf(f, first.assetId), { verdict: 'verified', reason: null });
  assert.deepEqual(addedUploads(uploads0), [path.basename(row.path)], 'exactly one file: the new copy (no .part, nothing else)');
});

test('promote again when the saved file has another size than its manifest says: the same asset, the new copy takes its place (a stat only inside the transaction: no read, no hash)', real, async (t) => {
  const f = await ready(t);
  const first = await f.promote();
  const [saved] = rowsOf(f.db, f.item.id);
  fs.appendFileSync(saved.path, Buffer.from([0]));
  const spy = spyTx(f.db);
  const watch = watchFs(spy.open);
  let again;
  try {
    again = await f.promote();
  } finally {
    watch.restore();
    spy.restore();
  }
  assert.equal(again.assetId, first.assetId);
  assert.deepEqual(watch.calls.filter((c) => c.name !== 'statSync'), [], 'only statSync inside the transaction');
  assert.ok(watch.calls.filter((c) => c.name === 'statSync').length >= 2, 'the old file and the new copy are looked at');
  const [row] = rowsOf(f.db, f.item.id);
  assert.notEqual(row.path, saved.path);
  assert.deepEqual(await verdictOf(f, first.assetId), { verdict: 'verified', reason: null });
});

test('promote again when the saved file is fine: the row is as it was (same path), the new copy is removed', real, async (t) => {
  const f = await ready(t);
  const first = await f.promote();
  const [saved] = rowsOf(f.db, f.item.id);
  const uploads = uploadNames();
  const again = await f.promote();
  assert.equal(again.assetId, first.assetId);
  assert.equal(rowsOf(f.db, f.item.id)[0].path, saved.path);
  assert.deepEqual(addedUploads(uploads), []);
});

test('the repairing copy changed before the transaction: file_changed, the row keeps its old path, the new copy is removed', real, async (t) => {
  const f = await ready(t);
  await f.promote();
  const [saved] = rowsOf(f.db, f.item.id);
  fs.rmSync(saved.path);
  const uploads = uploadNames();
  const spy = spyTx(f.db, { before: () => { for (const name of addedUploads(uploads).filter((n) => n.endsWith('.mp4'))) fs.appendFileSync(path.join(paths.uploads, name), Buffer.from([0])); } });
  try {
    const err = await refused(f.promote());
    assert.deepEqual([err.code, err.message, err.hint], ['file_changed', 'The file changed.', 'Try again.']);
  } finally {
    spy.restore();
  }
  assert.equal(rowsOf(f.db, f.item.id)[0].path, saved.path);
  assert.deepEqual(addedUploads(uploads), []);
});

// ---- review fix (LOW 5): the spec's hash and length are the ones recorded when the master was queued ----

test('the spec file is changed after the master was queued: the save still uses the sha256 and the seconds recorded in the job', real, async (t) => {
  const f = await ready(t);
  const recorded = { sha256: f.entry.payload.specSha256, seconds: f.entry.payload.specSeconds };
  assert.match(recorded.sha256, /^[0-9a-f]{64}$/);
  const spec = JSON.parse(fs.readFileSync(f.entry.specFile, 'utf8'));
  fs.writeFileSync(f.entry.specFile, JSON.stringify({ ...spec, duration: spec.duration + 4 }));
  assert.notEqual(sha256(fs.readFileSync(f.entry.specFile)), recorded.sha256, 'the file really is another now');
  await f.promote();
  const shot = JSON.parse(rowsOf(f.db, f.item.id)[0].meta_json).shot;
  assert.equal(shot.origin.specSha256, recorded.sha256);
  assert.equal(shot.line.secondsWanted, recorded.seconds);
});

test('a master queued with no recorded spec hash or length (an older build) is refused as not ready, nothing visible', real, async (t) => {
  const w = world3d(t);
  setLook(w, 's1', '3d');
  const entry = queueShotJob(w, { mode: 'master', seconds: 1, record: false });
  await finishMaster(w, entry);
  const before = { uploads: uploadNames(), state: approvalState(w.db, w.item.id) };
  const err = await refused((await load()).promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId: entry.job.id }));
  assert.deepEqual([err.code, err.status], ['shot_not_ready', 409]);
  assertNothingVisible({ ...w }, before, 'no recorded spec');
});

// ---- refusals before anything is written ----

test('a job that is not a succeeded master of this line is refused and nothing is visible: a preview, another line, another video, one still running, a half-written .part', real, async (t) => {
  const cases = {
    'a preview job': async (f) => { const e = queueShotJob(f, { mode: 'preview', status: 'succeeded' }); finishPreview(f, e); return e.job.id; },
    'a master job of another line': async (f) => { const e = queueShotJob(f, { mode: 'master', lineId: 's2' }); await finishMaster(f, e); return e.job.id; },
    'a master job of another video': async (f) => { const e = queueShotJob(f, { mode: 'master', contentId: 'cnt_other' }); await finishMaster(f, e); return e.job.id; },
    'a master job that is still running': async (f) => {
      const e = queueShotJob(f, { mode: 'master', status: 'running' });
      fs.mkdirSync(path.join(f.scratch, e.reelId, 'make'), { recursive: true });
      fs.writeFileSync(path.join(f.scratch, e.reelId, 'make', 'master.part.mp4'), Buffer.alloc(100, 3));
      return e.job.id;
    },
    'a succeeded job whose master was never renamed from .part': async (f) => { const e = queueShotJob(f, { mode: 'master' }); await finishMaster(f, e, { file: 'part' }); return e.job.id; },
    'a job id that does not exist': async () => 'job_doesnotexist1',
  };
  for (const [why, jobOf] of Object.entries(cases)) {
    const f = await ready(t);
    const jobId = await jobOf(f);
    const before = f.snap();
    const err = await refused(f.promote({ jobId }));
    assert.ok(err.status >= 400 && err.status < 500, `${why}: ${err.status}`);
    assertNothingVisible(f, before, why);
  }
});

test('the master file is gone from the scratch folder (the drive is unplugged): refused, nothing is visible', real, async (t) => {
  const f = await ready(t);
  fs.rmSync(f.master.file);
  const before = f.snap();
  const err = await refused(f.promote());
  assert.ok(err.status >= 400 && err.status < 500, String(err.status));
  assertNothingVisible(f, before, 'unavailable media');
});

test('the words of the line changed before the call: 409 shot_obsolete, nothing is visible', real, async (t) => {
  const f = await ready(t);
  const edited = { ...f.pkg, scenes: f.pkg.scenes.map((s) => (s.id === 's1' ? { ...s, narration: 'Completely other words for this first line, said another way.' } : s)) };
  addVersion(f.db, f.item.id, edited, { createdBy: 'test', note: 'A rewrite' });
  const before = f.snap();
  const err = await refused(f.promote());
  assert.deepEqual([err.code, err.status], ['shot_obsolete', 409]);
  assertNothingVisible(f, before, 'text changed');
});

test('the words changed while the copy was being staged (after the hash, before the transaction): 409 shot_obsolete, the staged copy is removed, no row', real, async (t) => {
  const f = await ready(t);
  const uploads = uploadNames();
  const spy = spyTx(f.db, {
    before: () => addVersion(f.db, f.item.id, { ...f.pkg, scenes: f.pkg.scenes.map((s) => (s.id === 's1' ? { ...s, narration: 'Other words, written while the copy was being made.' } : s)) }, { createdBy: 'test', note: 'A rewrite' }),
  });
  try {
    const err = await refused(f.promote());
    assert.deepEqual([err.code, err.status], ['shot_obsolete', 409]);
  } finally {
    spy.restore();
  }
  assert.equal(rowsOf(f.db, f.item.id).length, 0);
  assert.deepEqual(addedUploads(uploads), [], 'no staged file and no .part is left');
});

// ---- the hash cap (deterministic: capMs 0 aborts after the first chunk at any disk speed) ----

test('hash cap: with { capMs: 0 } the save ends with hash_cap, "The file could not be read." and the hint "Try again."; no row, no uploads file, no .part', real, async (t) => {
  const f = await ready(t);
  const before = f.snap();
  const err = await refused(f.promote({}, { capMs: 0 }));
  assert.deepEqual([err.code, err.message, err.hint], ['hash_cap', 'The file could not be read.', 'Try again.']);
  assertNothingVisible(f, before, 'hash cap');
  assert.ok(await f.promote(), 'with the default cap the same master saves');
});

// ---- crashes and a changed file ----

test('a failure after the copy and before the transaction: the staged .mp4 and any .part are removed, no row', real, async (t) => {
  const f = await ready(t);
  const uploads = uploadNames();
  let staged = [];
  const spy = spyTx(f.db, { before: () => { staged = addedUploads(uploads); throw new Error('the power went off'); } });
  try {
    await f.promote().then(() => assert.fail('the failure must reach the caller'), (e) => assert.ok(e));
  } finally {
    spy.restore();
  }
  assert.ok(staged.length >= 1, 'the test really stopped after the copy: a staged file stood in the uploads folder');
  assert.deepEqual(addedUploads(uploads), []);
  assert.equal(rowsOf(f.db, f.item.id).length, 0);
});

test('a failure after the commit and before the answer: the saved file is NOT removed; promoting again gives the same asset (no second row, no second version)', real, async (t) => {
  const f = await ready(t);
  const uploads = uploadNames();
  const versions = versionsOf(f.db, f.item.id);
  const spy = spyTx(f.db, { after: () => { throw new Error('the app was stopped after the commit'); } });
  try {
    await f.promote().then(() => assert.fail('the crash must reach the caller'), () => null);
  } finally {
    spy.restore();
  }
  const [row] = rowsOf(f.db, f.item.id);
  assert.ok(row, 'the commit stands');
  assert.deepEqual(addedUploads(uploads), [`${row.id}.mp4`], 'its file is still there');
  const again = await f.promote();
  assert.equal(again.assetId, row.id);
  assert.equal(rowsOf(f.db, f.item.id).length, 1);
  assert.deepEqual(addedUploads(uploads), [`${row.id}.mp4`]);
  assert.equal(versionsOf(f.db, f.item.id), versions);
});

test('size or time of the file changed between the hash and the transaction: file_changed, "The file changed.", hint "Try again.", rolled back: no row, no version, staged file removed', real, async (t) => {
  for (const [why, change] of [
    ['one byte appended', (file) => fs.appendFileSync(file, Buffer.from([0]))],
    ['same size, other modified time', (file) => { const st = fs.statSync(file); fs.utimesSync(file, st.atime, new Date(st.mtimeMs + 7000)); }],
  ]) {
    const f = await ready(t);
    const before = f.snap();
    const spy = spyTx(f.db, { before: () => { for (const name of addedUploads(before.uploads).filter((n) => n.endsWith('.mp4'))) change(path.join(paths.uploads, name)); } });
    try {
      const err = await refused(f.promote());
      assert.deepEqual([err.code, err.message, err.hint], ['file_changed', 'The file changed.', 'Try again.'], why);
    } finally {
      spy.restore();
    }
    assertNothingVisible(f, before, why);
  }
});

test('statSync throws inside the transaction (the drive dropped): file_changed, rolled back, no row, no version', real, async (t) => {
  const f = await ready(t);
  const before = f.snap();
  const spy = spyTx(f.db);
  const watch = watchFs(spy.open, { onStat: (file) => { if (insideUploads(file)) throw Object.assign(new Error('The drive was removed'), { code: 'EIO' }); } });
  try {
    const err = await refused(f.promote());
    assert.equal(err.code, 'file_changed');
  } finally {
    watch.restore();
    spy.restore();
  }
  assertNothingVisible(f, before, 'statSync threw');
});

test('no hash and no file read happens inside the transaction: of every file call between BEGIN and COMMIT only statSync is made (the stamp compare)', real, async (t) => {
  const f = await ready(t);
  const spy = spyTx(f.db);
  const watch = watchFs(spy.open);
  let answer;
  try {
    answer = await f.promote();
  } finally {
    watch.restore();
    spy.restore();
  }
  assert.ok(answer.assetId);
  assert.deepEqual(watch.calls.filter((c) => c.name !== 'statSync'), [], 'no read, open, copy, rename, delete, list or exists call inside the transaction');
  const stats = watch.calls.filter((c) => c.name === 'statSync');
  assert.ok(stats.length >= 1 && stats.every((c) => insideUploads(c.file)), 'the stamp of the uploads file is compared inside it');
});

// ---- the switch and the routes ----

test('switch off: the promote route AND the master route answer 409 promotion_off with the off sentence as message and hint; nothing is written', real, async (t) => {
  const f = await ready(t, { promotion: false });
  const router = routesOf(f);
  const jobs = f.db.get('SELECT COUNT(*) AS n FROM jobs').n;
  const before = f.snap();
  for (const [route, body] of [['promote', f.body], ['master', { versionId: f.version.id }]]) {
    const reply = await callRoute(router, 'POST', `/api/content/${f.item.id}/shots/s1/${route}`, body);
    assert.equal(reply.status, 409, `${route}: ${JSON.stringify(reply.body)}`);
    assert.deepEqual([reply.body.error.code, reply.body.error.message, reply.body.error.hint], ['promotion_off', OFF.message, OFF.hint], route);
  }
  assert.equal(f.db.get('SELECT COUNT(*) AS n FROM jobs').n, jobs, 'no master was queued');
  assertNothingVisible(f, before, 'switch off');
});

test('switch on: POST .../promote saves and answers { assetId, state: "saved", next: "Run checks again" }', real, async (t) => {
  const f = await ready(t);
  const reply = await callRoute(routesOf(f), 'POST', `/api/content/${f.item.id}/shots/s1/promote`, f.body);
  assert.ok([200, 201].includes(reply.status), JSON.stringify(reply.body));
  assert.deepEqual([reply.body.ok, reply.body.error], [true, null]);
  assert.deepEqual({ state: reply.body.data.state, next: reply.body.data.next }, { state: 'saved', next: 'Run checks again' });
  assert.equal(rowsOf(f.db, f.item.id)[0].id, reply.body.data.assetId);
});

test('inline guard: the master and promote routes refuse a request that came through the phone name with 403 laptop_only (the PHONE_BLOCKED entry answers first over HTTP)', real, async (t) => {
  const f = await ready(t);
  const router = routesOf(f);
  const before = f.snap();
  for (const [route, body] of [['promote', f.body], ['master', { versionId: f.version.id }]]) {
    const reply = await callRoute(router, 'POST', `/api/content/${f.item.id}/shots/s1/${route}`, body, { phone: true });
    assert.deepEqual([reply.status, reply.body.error.code], [403, 'laptop_only'], route);
  }
  assertNothingVisible(f, before, 'phone');
});

// ---- the old path: a promoted master plays without the manifest ----

function serve(router, fn) {
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const route = router.match(req.method, u.pathname);
    req.viaPhone = false;
    try {
      await route.handler(req, res, route.params, u);
    } catch (err) {
      fail(res, err);
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)).then(async () => {
    try {
      return await fn(`http://127.0.0.1:${server.address().port}`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

test('guard (green before and after): an ai_video of this video that has no manifest is served by the clip route as video/mp4', real, async (t) => {
  const f = world3d(t);
  const id = newId('ast');
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${id}.mp4`);
  fs.copyFileSync(await tinyFile('master'), file);
  t.after(() => fs.rmSync(file, { force: true }));
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES (?, 'ai_video', ?, 'c.mp4', 'x', 'generated', 'owned', '[]', ?, ?, '{}')", id, file, f.item.id, nowIso());
  await serve(routesOf(f), async (base) => {
    const res = await fetch(`${base}/api/content/${f.item.id}/clips/${id}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'video/mp4');
  });
});

test('old path: a promoted master plays through the clip route with its manifest AND with meta_json.shot stripped (an old reader never needs it)', real, async (t) => {
  const f = await ready(t);
  const { assetId } = await f.promote();
  const size = fs.statSync(path.join(paths.uploads, `${assetId}.mp4`)).size;
  await serve(routesOf(f), async (base) => {
    for (const why of ['with the manifest', 'without the manifest']) {
      if (why === 'without the manifest') f.db.run("UPDATE assets SET meta_json = '{}' WHERE id = ?", assetId);
      const res = await fetch(`${base}/api/content/${f.item.id}/clips/${assetId}`);
      assert.equal(res.status, 200, why);
      assert.equal(res.headers.get('content-type'), 'video/mp4', why);
      assert.equal((await res.arrayBuffer()).byteLength, size, why);
    }
  });
});

// ---- P08 re-review: a pick may take the place of a pick, never of a shot the app made ----

test('commit with replace (a pick of his) keeps promotion_conflict when the row is a 3D shot made by the app: its manifest and credit are not rewritten', real, async (t) => {
  const f = await ready(t);
  await f.promote();
  const [row] = rowsOf(f.db, f.item.id);
  const shot = JSON.parse(row.meta_json).shot;
  assert.equal(shot.origin.route, '3d-kit', 'the row is the app\'s own');
  const { commit } = await load();
  const other = { ...shot, payloadDigest: 'e'.repeat(64) };
  const ids = { contentId: f.item.id, versionId: f.version.id, lineId: 's1' };
  assert.throws(
    () => commit(f.ctx, { ids, line: null, manifest: other, names: null, copy: null, rights: { credit: 'Chosen by you', note: 'x' }, replace: true }),
    (err) => err.code === 'promotion_conflict' && err.status === 409,
  );
  const [after] = rowsOf(f.db, f.item.id);
  assert.deepEqual([after.meta_json, after.attribution], [row.meta_json, row.attribution], 'the row is as it was');
});
