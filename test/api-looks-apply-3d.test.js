// P07 S9 (C3): POST /api/content/:id/looks/apply with a saved full-size 3D shot (src/looks/apply-service.js, src/looks/shot-apply.js). The older cases of
// Next: Check stay in api-looks-apply.test.js, untouched; these are the ones that need a real saved shot (tiny real master, so FFmpeg must be installed).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { nowIso } from '../src/core/util.js';
import { updateSettings } from '../src/core/settings.js';
import { applyLooksToVideo } from '../src/looks/apply-service.js';
import { listRows } from '../src/looks/line-looks.js';
import { validatePackage } from '../src/content/package-schema.js';
import { OK_CHECKS, SIGNAL_DEPS, approvalState, approveAndSchedule } from './looks-make-helpers.js';
import { callRoute as callWorld, plantSaved, queueShotJob, real, routesOf, setLook as setThreeDLook, spyTx, watchFs, world3d } from './looks-master-helpers.js';

// ---- P07 S9 (C3): a saved full-size 3D shot goes into the video ----
// A video whose first line is a 3D line with a saved shot of its words (the tiny real master of looks-master-helpers, 1 s: the first line is two words, so
// its board length is the 1 s minimum), the other lines Text cards. The routes are the real ones; `direct` calls the service with its test-only seams.

const THREE_D_SENTENCE = 'Shot 1 uses 3D, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.';
const USING_APPROVED = 'Using this 3D shot makes a new version. It needs a new OK.';
const USING_SCHEDULED = 'Using this 3D shot makes a new version. It needs a new OK. Your scheduled post will stop.';
const LOOKS_APPROVED = 'Putting these looks into the video needs a new OK.';
const LOOKS_SCHEDULED = 'Putting these looks into the video needs a new OK. Your scheduled post will stop.';
const shortFirstLine = (p) => ({ ...p, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Hello DeepSeek.' } : s)) });
const splitLayout = (p) => ({ ...shortFirstLine(p), presenter: { ...p.presenter, layout: 'split' } }); // a presenter that is split for this video: a 3D shot on its opening point is allowed (the face-first refusal is in looks-shot-blocks.test.js)

async function threeD(t, { promotion = true, plant = true, first = '3d' } = {}) {
  const w = world3d(t, { promotion, mutate: splitLayout });
  setThreeDLook(w, 's1', first);
  for (const id of w.lineIds.slice(1)) setThreeDLook(w, id, 'text');
  const planted = plant ? await plantSaved(t, w) : null;
  const router = routesOf(w);
  const shown = async () => (await callWorld(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  const bodyOf = async (body = {}) => { const d = await shown(); return { revs: Object.fromEntries(d.lines.map((l) => [l.lineId, l.rev])), versionId: d.versionId, ...body }; };
  const apply = async (body) => callWorld(router, 'POST', `/api/content/${w.item.id}/looks/apply`, await bodyOf(body));
  /** the service itself, with the seams: deps (hashCapMs), beforeWrite (runs after every outer check, before the transaction) and ctx (another request context) */
  const direct = async (body, { deps = {}, beforeWrite, ctx = w.ctx } = {}) => {
    const sent = await bodyOf(body);
    return applyLooksToVideo(ctx, w.item.id, { ...sent, revs: new Map(Object.entries(sent.revs)) }, { checks: OK_CHECKS, deps: { ...SIGNAL_DEPS, ...deps }, beforeWrite });
  };
  const versions = () => w.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', w.item.id).n;
  const scene1 = () => currentVersion(w.db, w.item.id).package.scenes.find((s) => s.id === 's1');
  const nothingWritten = () => { const before = approvalState(w.db, w.item.id); return () => assert.equal(approvalState(w.db, w.item.id), before, 'nothing was written'); };
  return { ...w, planted, router, shown, apply, direct, versions, scene1, nothingWritten };
}
const errorOf = (reply, status = 409) => { assert.equal(reply.status, status, JSON.stringify(reply.body)); assert.equal(reply.body.ok, false); return reply.body.error; };

test('3D: a verified saved shot goes into the video as an AI clip on its line: one new version, one render, the disclosure set, the looks as they were', real, async (t) => {
  const w = await threeD(t);
  const rows = JSON.stringify(listRows(w.db, w.item.id));
  const versions = w.versions();
  const reply = await w.apply();
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['job', 'versionId']);
  assert.equal(w.versions(), versions + 1);
  const now = currentVersion(w.db, w.item.id);
  assert.equal(reply.body.data.versionId, now.id);
  assert.deepEqual([w.scene1().broll.kind, w.scene1().broll.assetId], ['ai', w.planted.id]);
  assert.ok(validatePackage(now.package).ok);
  assert.equal(now.package.disclosures.syntheticVideo, true, 'the AI clip disclosure follows');
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1);
  assert.equal(JSON.stringify(listRows(w.db, w.item.id)), rows, 'his looks are kept: the line is still a 3D line');
  assert.equal(w.db.get('SELECT kind FROM assets WHERE id = ?', w.scene1().broll.assetId).kind, 'ai_video');
});

test('guard (green before and after): a 3D line with no saved shot, or with the switch off, is refused with the old words and nothing is written', real, async (t) => {
  for (const options of [{ plant: false }, { promotion: false }, { promotion: false, plant: false }]) {
    const w = await threeD(t, options);
    const done = w.nothingWritten();
    const error = errorOf(await w.apply());
    assert.deepEqual([error.code, error.message], ['look_unsupported', THREE_D_SENTENCE], JSON.stringify(options));
    done();
  }
});

test('guard (green before and after): stale revs are refused before anything else, with the Mix words', real, async (t) => {
  const w = await threeD(t);
  const sent = await w.shown();
  const revs = Object.fromEntries(sent.lines.map((l) => [l.lineId, l.rev]));
  setThreeDLook(w, 's2', 'face'); // another window changed a line
  const error = errorOf(await callWorld(w.router, 'POST', `/api/content/${w.item.id}/looks/apply`, { revs, versionId: sent.versionId }));
  assert.equal(error.message, 'The looks changed in another window. Reload.');
});

test('P07 S11a, T5 newer draft: a tab opened before a newer draft (same lines, same revs, an older version id) is refused with Reload and writes nothing; read again, the saved shot goes in', real, async (t) => {
  const w = await threeD(t);
  const sent = await w.shown();
  const oldTab = { revs: Object.fromEntries(sent.lines.map((l) => [l.lineId, l.rev])), versionId: sent.versionId };
  addVersion(w.db, w.item.id, currentVersion(w.db, w.item.id).package, { createdBy: 'test', note: 'Same lines' }); // a newer draft: no line rev moves
  assert.notEqual(currentVersion(w.db, w.item.id).id, oldTab.versionId);
  const done = w.nothingWritten();
  const versions = w.versions();
  const error = errorOf(await callWorld(w.router, 'POST', `/api/content/${w.item.id}/looks/apply`, oldTab));
  assert.equal(error.code, 'conflict');
  assert.match(error.message, /Reload/);
  done();
  assert.equal(w.versions(), versions, 'no version is made');
  assert.equal(w.scene1().broll, undefined, 'the video does not show the shot');
  assert.equal((await w.apply()).status, 202, 'the saved shot belongs to the line\'s words, so the newer draft takes it');
  assert.deepEqual([w.scene1().broll.kind, w.scene1().broll.assetId], ['ai', w.planted.id]);
});

test('3D: a saved shot whose file changed, or whose drive is not there, is not let in: 409, the old words, nothing written, the pick and the row are kept', real, async (t) => {
  const changed = await threeD(t);
  const bytes = fs.readFileSync(changed.planted.file);
  fs.writeFileSync(changed.planted.file, Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from([bytes.at(-1) ^ 0xff])])); // same size, other bytes
  const gone = await threeD(t);
  fs.rmSync(gone.planted.file); // D: unplugged
  for (const w of [changed, gone]) {
    const rows = JSON.stringify(listRows(w.db, w.item.id));
    const done = w.nothingWritten();
    const error = errorOf(await w.apply());
    assert.deepEqual([error.code, error.message], ['look_unsupported', THREE_D_SENTENCE]);
    done();
    assert.equal(JSON.stringify(listRows(w.db, w.item.id)), rows, 'his pick is kept');
    assert.ok(w.db.get('SELECT id FROM assets WHERE id = ?', w.planted.id), 'nothing is discarded');
  }
  const line = (await gone.shown()).lines.find((l) => l.lineId === 's1');
  assert.deepEqual([line.look, line.canApply], ['3d', false]);
});

test('3D: the file changing after the checks and before the write (size or time differs inside the transaction) is 409 file_changed, "The file changed." / "Try again.", no version', real, async (t) => {
  const w = await threeD(t);
  const done = w.nothingWritten();
  await assert.rejects(
    w.direct({}, { beforeWrite: () => fs.appendFileSync(w.planted.file, Buffer.from([0])) }),
    (err) => err.code === 'file_changed' && err.status === 409 && err.message === 'The file changed.' && err.hint === 'Try again.',
  );
  done();
  assert.equal(w.scene1().broll, undefined, 'the video does not show it');
});

test('3D: the same time with other content size or only a new modified time is also a change; a drive that drops inside the transaction (statSync throws) rolls back: file_changed, no row, no version', real, async (t) => {
  const touched = await threeD(t);
  const done = touched.nothingWritten();
  const later = new Date(Date.now() + 5000);
  await assert.rejects(touched.direct({}, { beforeWrite: () => fs.utimesSync(touched.planted.file, later, later) }), (err) => err.code === 'file_changed');
  done();
  const dropped = await threeD(t);
  const doneDropped = dropped.nothingWritten();
  const spy = spyTx(dropped.db);
  const watch = watchFs(spy.open, { onStat: (file) => { if (file === dropped.planted.file) throw Object.assign(new Error('EIO'), { code: 'EIO' }); } });
  try {
    await assert.rejects(dropped.direct({}), (err) => err.code === 'file_changed' && err.status === 409);
  } finally {
    watch.restore();
    spy.restore();
  }
  doneDropped();
});

test('3D: no read or hash of the master happens inside the transaction: only one statSync of it (the hash is made before, async)', real, async (t) => {
  const w = await threeD(t);
  const spy = spyTx(w.db);
  const watch = watchFs(spy.open);
  let reply;
  try {
    reply = await w.direct({});
  } finally {
    watch.restore();
    spy.restore();
  }
  assert.ok(reply.versionId, 'the apply went through');
  const own = watch.calls.filter((c) => c.file === w.planted.file);
  assert.deepEqual([...new Set(own.map((c) => c.name))], ['statSync'], `the master was touched inside the transaction only by statSync: ${JSON.stringify(own)}`);
  assert.equal(own.length, 1, 'one stat');
});

test('3D: the asset row going away after the checks is a conflict, not a version', real, async (t) => {
  const w = await threeD(t);
  const done = w.nothingWritten();
  await assert.rejects(w.direct({}, { beforeWrite: () => w.db.run('DELETE FROM assets WHERE id = ?', w.planted.id) }), (err) => err.code === 'conflict' && err.status === 409);
  done();
});

// ---- P07 review M2: the asset's CURRENT path must still be the one that was hashed ----

const copyInUploads = (t, from, name) => { const dest = path.join(paths.uploads, name); fs.copyFileSync(from, dest); t.after(() => fs.rmSync(dest, { force: true })); return dest; };

test('RED (M2): the asset row pointing to another file after the checks is 409 file_changed ("The file changed." / "Try again."), no version', real, async (t) => {
  const w = await threeD(t);
  const other = copyInUploads(t, w.planted.file, `${w.planted.id}-other.mp4`);
  const done = w.nothingWritten();
  await assert.rejects(
    w.direct({}, { beforeWrite: () => w.db.run('UPDATE assets SET path = ? WHERE id = ?', other, w.planted.id) }),
    (err) => err.code === 'file_changed' && err.status === 409 && err.message === 'The file changed.' && err.hint === 'Try again.',
  );
  done();
  assert.equal(w.scene1().broll, undefined, 'the video does not show it');
});

test('guard (green before and after): the same file written another way in the row is not a change', real, async (t) => {
  const w = await threeD(t);
  const spelled = [paths.uploads, '..', path.basename(paths.uploads), path.basename(w.planted.file)].join(path.sep); // not normalised: another spelling of the same place
  assert.notEqual(spelled, w.planted.file);
  const reply = await w.direct({}, { beforeWrite: () => w.db.run('UPDATE assets SET path = ? WHERE id = ?', spelled, w.planted.id) });
  assert.ok(reply.versionId);
  assert.equal(w.scene1().broll.assetId, w.planted.id);
});

// ---- P07 review M3: a 3D shot job of the video (the preview or the full-size shot, engine.reels) that is waiting or running blocks Apply ----

test('RED (M3): a queued, running or paused 3D job of this video refuses Apply with shot_job_active, before the write and inside it; nothing is written', real, async (t) => {
  for (const [mode, status] of [['master', 'running'], ['master', 'queued'], ['master', 'paused'], ['preview', 'running']]) {
    const w = await threeD(t);
    queueShotJob(w, { mode, status });
    const done = w.nothingWritten();
    const error = errorOf(await w.apply());
    assert.deepEqual([error.code, error.message], ['shot_job_active', 'Shot 1 is still being made.'], `${mode} ${status}`);
    assert.deepEqual(error.details, { shots: [1] });
    done();
  }
  const late = await threeD(t);
  const versions = late.versions();
  await assert.rejects(late.direct({}, { beforeWrite: () => queueShotJob(late, { mode: 'master', status: 'running' }) }), (err) => err.code === 'shot_job_active' && err.status === 409);
  assert.equal(late.scene1().broll, undefined, 'the video does not show it');
  assert.equal(late.versions(), versions, 'no new version');
});

test('guard (green before and after): a finished 3D job, or a running one of another video, does not block Apply', real, async (t) => {
  for (const status of ['succeeded', 'failed', 'cancelled']) {
    const w = await threeD(t);
    queueShotJob(w, { mode: 'master', status });
    assert.equal((await w.apply()).status, 202, status);
  }
  const other = await threeD(t);
  queueShotJob(other, { mode: 'master', status: 'running', contentId: 'cnt_other' });
  assert.equal((await other.apply()).status, 202, 'a job of another video');
});

test('3D: the hash is capped (deterministic: hashCapMs 0 stops at any disk speed): 409 hash_cap, "The file could not be read." / "Try again.", no new version', real, async (t) => {
  const w = await threeD(t);
  const done = w.nothingWritten();
  await assert.rejects(
    w.direct({}, { deps: { hashCapMs: 0 } }),
    (err) => err.code === 'hash_cap' && err.status === 409 && err.message === 'The file could not be read.' && err.hint === 'Try again.',
  );
  done();
  assert.ok((await w.direct({})).versionId, 'with the default cap the same call goes through');
});

test('3D: applying again with no change is 202 with job null and adds no version (idempotent)', real, async (t) => {
  const w = await threeD(t);
  assert.equal((await w.apply()).status, 202);
  const done = w.nothingWritten();
  const again = await w.apply();
  assert.equal(again.status, 202, JSON.stringify(again.body));
  assert.equal(again.body.data.job, null);
  done();
});

/** a post that is scheduled (a row of its own, so it can stand without the video being approved) */
function scheduleOnly(w) {
  const now = nowIso();
  w.db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at, revoked_at) VALUES ('apr_s9', ?, ?, 'h', 'approved', 'owner', ?, ?)", w.item.id, currentVersion(w.db, w.item.id).id, now, now);
  w.db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, created_at, updated_at) VALUES ('pst_s9', ?, 'youtube', ?, 'apr_s9', 'scheduled', 'api', ?, ?, ?)", w.item.id, currentVersion(w.db, w.item.id).id, now, now, now);
}

test('3D needs_confirm fires for approved, scheduled and both, with the server\'s own sentence; the details say threeD: true; neither asks nothing', real, async (t) => {
  const cases = [
    ['approved only', (w) => w.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', currentVersion(w.db, w.item.id).id, w.item.id), USING_APPROVED, { approved: true, scheduled: false, threeD: true }],
    ['scheduled only', scheduleOnly, USING_APPROVED, { approved: false, scheduled: true, threeD: true }], // H1: no OK is taken back and no post is cancelled here (a new version cancels posts only with an approval), so no "will stop"
    ['approved and scheduled', approveAndSchedule, USING_SCHEDULED, { approved: true, scheduled: true, threeD: true }],
  ];
  for (const [name, arrange, sentence, details] of cases) {
    const w = await threeD(t);
    arrange(w);
    const done = w.nothingWritten();
    const error = errorOf(await w.apply());
    assert.deepEqual([error.code, error.message, error.hint], ['needs_confirm', sentence, 'Confirm to go on, or leave the looks as they are.'], name);
    assert.deepEqual(error.details, details, name);
    done();
  }
  const neither = await threeD(t);
  assert.equal((await neither.apply()).status, 202, 'neither approved nor scheduled: no confirm and no sentence');
});

test('3D confirm: sending the same call with confirm: true goes on, revokes the OK once and stops the scheduled post; the next call changes nothing', real, async (t) => {
  const w = await threeD(t);
  const old = approveAndSchedule(w);
  assert.equal(errorOf(await w.apply()).code, 'needs_confirm');
  const reply = await w.apply({ confirm: true, confirmThreeD: true });
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.notEqual(currentVersion(w.db, w.item.id).id, old.id);
  assert.equal(w.db.get('SELECT approved_version_id AS v FROM content_items WHERE id = ?', w.item.id).v, null);
  assert.ok(w.db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_d2'").revoked_at);
  assert.equal(w.db.get("SELECT state FROM posts WHERE id = 'pst_d2'").state, 'cancelled');
  const done = w.nothingWritten();
  assert.equal((await w.apply({ confirm: true, confirmThreeD: true })).status, 202);
  done();
});

test('guard (green before and after): a looks-only Apply on an approved video keeps today\'s sentence, with and without a scheduled post', real, async (t) => {
  const approved = await threeD(t, { first: 'text' });
  approved.db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', currentVersion(approved.db, approved.item.id).id, approved.item.id);
  assert.equal(errorOf(await approved.apply()).message, LOOKS_APPROVED);
  const scheduled = await threeD(t, { first: 'text' });
  approveAndSchedule(scheduled);
  assert.equal(errorOf(await scheduled.apply()).message, LOOKS_SCHEDULED);
});

test('RED (H1): a looks-only Apply on a video that is scheduled but not approved asks, and does not say a post will stop; approved and scheduled still does, and still cancels the post', real, async (t) => {
  const only = await threeD(t, { first: 'text' });
  scheduleOnly(only);
  const error = errorOf(await only.apply());
  assert.deepEqual([error.code, error.message, error.details], ['needs_confirm', LOOKS_APPROVED, { approved: false, scheduled: true }]);
  const both = await threeD(t, { first: 'text' });
  approveAndSchedule(both);
  assert.equal(errorOf(await both.apply()).message, LOOKS_SCHEDULED);
  assert.equal((await both.apply({ confirm: true })).status, 202);
  assert.equal(both.db.get("SELECT state FROM posts WHERE id = 'pst_d2'").state, 'cancelled', 'the post is cancelled, as the sentence said');
});

test('3D: a saved shot made again after the approval is a new version and takes the OK back (the only action that does)', real, async (t) => {
  const w = await threeD(t);
  assert.equal((await w.apply()).status, 202);
  const approved = approveAndSchedule(w);
  const second = await plantSaved(t, w); // the line was made again and saved again
  assert.equal(errorOf(await w.apply()).message, USING_SCHEDULED);
  assert.equal((await w.apply({ confirm: true, confirmThreeD: true })).status, 202);
  assert.notEqual(currentVersion(w.db, w.item.id).id, approved.id);
  assert.equal(w.scene1().broll.assetId, second.id, 'the new shot is the one in the video');
  assert.ok(w.db.get("SELECT revoked_at FROM approvals WHERE id = 'apr_d2'").revoked_at);
});

test('3D: when the video already shows the saved shot, a change of another line is a looks-only Apply: today\'s sentence, not the 3D one', real, async (t) => {
  const w = await threeD(t);
  assert.equal((await w.apply()).status, 202);
  const approved = approveAndSchedule(w);
  setThreeDLook(w, 's2', 'face'); // another line changes; the 3D line keeps its shot
  assert.equal(errorOf(await w.apply()).message, LOOKS_SCHEDULED);
  assert.equal((await w.apply({ confirm: true })).status, 202);
  assert.notEqual(currentVersion(w.db, w.item.id).id, approved.id);
  assert.equal(w.scene1().broll.assetId, w.planted.id, 'the shot is still in the video');
});

// ---- M1: the confirm says which sentence he saw (confirmThreeD) ----
// The server words two questions: the looks-only one and the 3D one. A Confirm that was said to the looks-only question must never let a 3D shot in:
// a shot saved while the question was open is a different change than the one he confirmed.

test('M1: a shot saved while the looks-only question was open is not let in by that Confirm: 409 with the 3D sentence, nothing written, and the new client\'s echo goes on', real, async (t) => {
  const w = await threeD(t);
  assert.equal((await w.apply()).status, 202); // the video shows shot A on line 1
  const approved = approveAndSchedule(w);
  setThreeDLook(w, 's2', 'face'); // another line changes
  const asked = errorOf(await w.apply());
  assert.equal(asked.message, LOOKS_SCHEDULED);
  assert.deepEqual(asked.details, { approved: true, scheduled: true }, 'the looks-only question stays exactly as it was');
  const second = await plantSaved(t, w); // while the question is open, the line is made again and saved again: shot B
  const done = w.nothingWritten();
  const error = errorOf(await w.apply({ confirm: true })); // his Confirm answers the looks-only question
  assert.deepEqual([error.code, error.message], ['needs_confirm', USING_SCHEDULED]);
  assert.deepEqual(error.details, { approved: true, scheduled: true, threeD: true });
  done();
  assert.equal(w.scene1().broll.assetId, w.planted.id, 'shot A is still the one in the video');
  const reply = await w.apply({ confirm: true, confirmThreeD: true }); // he read the 3D sentence and confirmed it
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.notEqual(currentVersion(w.db, w.item.id).id, approved.id);
  assert.equal(w.scene1().broll.assetId, second.id);
});

test('M1: an old client (confirm: true and no confirmThreeD) on a 3D change is asked again, even with confirmThreeD: false; nothing is written', real, async (t) => {
  for (const extra of [{}, { confirmThreeD: false }]) {
    const w = await threeD(t);
    approveAndSchedule(w);
    const done = w.nothingWritten();
    const versions = w.versions();
    const error = errorOf(await w.apply({ confirm: true, ...extra }));
    assert.deepEqual([error.code, error.message, error.details.threeD], ['needs_confirm', USING_SCHEDULED, true], JSON.stringify(extra));
    done();
    assert.equal(w.versions(), versions, 'no new version');
  }
});

test('M1: a looks-only change takes confirm: true with or without confirmThreeD; its question never carries threeD', real, async (t) => {
  for (const extra of [{}, { confirmThreeD: true }, { confirmThreeD: false }]) {
    const w = await threeD(t, { first: 'text' });
    approveAndSchedule(w);
    const asked = errorOf(await w.apply());
    assert.deepEqual(Object.keys(asked.details).sort(), ['approved', 'scheduled'], 'exactly the old details');
    assert.equal((await w.apply({ confirm: true, ...extra })).status, 202, JSON.stringify(extra));
  }
});

test('M1: confirmThreeD must be true or false: any other value is a 422 and nothing is written', real, async (t) => {
  const w = await threeD(t);
  approveAndSchedule(w);
  const done = w.nothingWritten();
  for (const bad of ['yes', 1, null, []]) assert.equal((await w.apply({ confirm: true, confirmThreeD: bad })).status, 422, JSON.stringify(bad));
  done();
});

// ---- L5: the switch is looked at again inside the write, from the database ----
// A request's `ctx.settings` is a snapshot (the route parses a fresh copy per request): turning the switch off elsewhere never reaches it, so the write
// reads the switch from the settings table.

const setSwitch = (w, on) => updateSettings(w.db, { engineReels: { shotPromotion: on } }, 'test');

async function refusedAfterSwitchOff(w, ctx) {
  const done = w.nothingWritten();
  const versions = w.versions();
  await assert.rejects(
    w.direct({}, { ctx, beforeWrite: () => setSwitch(w, false) }),
    (err) => err.code === 'look_unsupported' && err.status === 409 && err.message === THREE_D_SENTENCE && JSON.stringify(err.details) === JSON.stringify({ shots: [1] }),
  );
  done();
  assert.equal(w.versions(), versions, 'no new version');
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0, 'no render');
}

test('L5: the switch turned off in the database after the checks and before the write is refused inside the write with the old look_unsupported words; nothing is written', real, async (t) => {
  await refusedAfterSwitchOff(await threeD(t));
});

test('L5: the same when the request\'s settings are a detached copy with the switch ON (what a real request has): the write reads the database', real, async (t) => {
  const w = await threeD(t);
  const detached = { ...w.ctx, settings: structuredClone(w.settings) };
  assert.equal(detached.settings.engineReels.shotPromotion, true, 'the snapshot still says on');
  await refusedAfterSwitchOff(w, detached);
  assert.equal(detached.settings.engineReels.shotPromotion, true, 'and it stays a snapshot: the refusal did not come from it');
});

test('L5: the switch still on at the write changes nothing: the same call goes in (a detached snapshot too)', real, async (t) => {
  const w = await threeD(t);
  const reply = await w.direct({}, { ctx: { ...w.ctx, settings: structuredClone(w.settings) }, beforeWrite: () => setSwitch(w, true) });
  assert.ok(reply.versionId);
  assert.equal(w.scene1().broll.assetId, w.planted.id);
});
