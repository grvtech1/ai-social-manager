// P06 S4a (C1): the `master` mode of the engine.reels job (src/jobs/engine-reels.js), the way a master is queued (adapters/3d.js start with
// { master: true }, enqueueEngineJob's maxAttempts) and answered (the master route of src/web/api-shots-make.js), and the engine routes' views of it
// (src/web/engine-reels-support.js: jobSummary, jobDetail). Fake: only the engine runner (it writes a tiny REAL 1080x1920 master). Real: the job,
// the spec of the shot (written where the adapter writes it), the snapshot, the disk guard, the files, ffprobe, the router and the database.
// Assumptions (the S4a hand-back lists them): a master is { mode: 'master' } with no `range`; its result is
//   { mode: 'master', reelId, masterFile: 'make/master.mp4', bytes, sha256, windows, minutes, gpu }; the engine is told to write make/master.part.mp4
//   (preview:false, gate:'warn') and the job renames it after ffprobe (1080x1920, 30 fps, no sound) and the sha256 pass; a failure removes the .part.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../src/core/errors.js';
import { paths } from '../src/config.js';
import { nowIso, sha256, sha256File } from '../src/core/util.js';
import { ENGINE_TIMEOUTS, LOCK_GRACE_MS, SNAPSHOT_FOLDER, engineReelsJob, prepare, renderLimits } from '../src/jobs/engine-reels.js';
import { kitId } from '../src/reels/kit-id.js';
import { claimNext, enqueue, fail as failJob } from '../src/jobs/queue.js';
import { maxRunFor } from '../src/jobs/worker.js';
import { DISK } from '../src/reels/engine-disk.js';
import { REMAKES_PER_VIDEO, WAITING_PER_VIDEO } from '../src/looks/limits.js';
import { applyPlan } from '../src/looks/line-looks.js';
import { startShot } from '../src/looks/shot-render.js';
import { lineHash, wordsOf } from '../src/looks/text-hash.js';
import { DISCLOSURE, jobDetail, jobSummary } from '../src/web/engine-reels-support.js';
import { world as engineRoutes } from './engine-reels-world.js';
import { SPLIT, shotJob } from './looks-make-helpers.js';
import {
  callRoute, finishMaster, finishPreview, queueShotJob, real, routesOf, setLook, setStatus, tinyFile, world3d,
} from './looks-master-helpers.js';

const GOOD = { v: 1, tool: 'render', ok: true, code: 'ok', exit: 0, retryable: false, message: '' };
const answer = (extra = {}) => ({ result: { ...GOOD, ...extra }, exitCode: 0, progress: {}, tail: [] });
const settingsWith = (over = {}) => ({ engineReels: { enabled: true, minFreeDiskMB: 600, minFreeMemoryMB: 3000, cacheMaxMB: 400, lockWaitMinutes: 5, ...over } });

/** A 3D line with a master job (its one-line spec on disk) and a runner that stands in for the engine; `job(extra)` runs the engine job for it. */
async function runner(t) {
  const w = world3d(t);
  const entry = queueShotJob(w, { mode: 'master', seconds: 1 });
  const good = await tinyFile('master');
  const runs = [];
  const logs = [];
  const behave = {};
  const wrote = (out, from = good) => {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(from, out);
    return answer({ windows: { total: 3, cached: 1, rendered: 2 }, gpu: { used: 'd3d11' }, secs: 90, outputs: [{ kind: 'video', path: out, bytes: fs.statSync(out).size, sha256: null }] });
  };
  const run = async (o) => {
    runs.push({ tool: o.tool, options: o.options, timeoutMs: o.timeoutMs, reelId: o.reelId });
    const step = o.options.dryRun ? 'dry' : 'render';
    if (behave[step]) return behave[step](o, wrote);
    return o.options.dryRun ? answer({ windows: { total: 3, cached: 1, rendered: 0 } }) : wrote(o.options.out);
  };
  const never = (what) => async () => { throw new Error(`${what} must not be called for a master`); };
  const job = (extra = {}, payload = entry.payload) => engineReelsJob({
    db: null, settings: settingsWith(), payload, log: (m, d, l = 'info') => logs.push({ m, l }), reelsRoot: w.root,
    _run: run, _import: never('the filing'), _muxPreview: never('the sound mux'), _prepareAudio: never('the audio check'),
    _freeCommitMb: async () => 16_000, _freeMB: () => 100_000, _dirs: { mediaDir: path.join(w.base, 'media'), systemDir: w.base },
    _tools: { reelEngineScratchDir: w.scratch }, _env: {}, ...extra,
  });
  const folder = path.join(w.scratch, entry.reelId, 'make');
  return { ...w, entry, runs, logs, behave, wrote, job, folder, good, leftovers: () => (fs.existsSync(path.join(w.scratch, SNAPSHOT_FOLDER)) ? fs.readdirSync(path.join(w.scratch, SNAPSHOT_FOLDER)) : []) };
}

const rejects = async (promise) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err, 'the job must fail');
  return err;
};

// ---- the mode, its time limit and its result ----

test('ENGINE_TIMEOUTS.master is 30 minutes, as the preview (to be tuned after C0)', () => {
  assert.equal(ENGINE_TIMEOUTS.master, 30 * 60_000);
});

test('the master payload is accepted by the engine job\'s own rules: mode "master", no range, the same reel id as the preview of the same spec', (t) => {
  const w = world3d(t);
  const preview = queueShotJob(w, { mode: 'preview', seconds: 1 });
  const master = queueShotJob(w, { mode: 'master', seconds: 1 });
  const checked = prepare({ payload: master.payload, settings: { engineReels: { enabled: true } }, reelsRoot: w.root, _tools: { reelEngineScratchDir: w.scratch }, _env: {} });
  assert.equal(checked.mode, 'master');
  assert.equal(checked.range ?? null, null, 'a master has no range');
  assert.equal(checked.reelId, preview.reelId, 'the master is made in the folder of the reel of its preview');
});

test('lock wait (RED, N7): renderLimits("master") has finite numbers for a wait of 0, 5 and 40 minutes; the branch comes from the room, not from the mode name', () => {
  const worker = maxRunFor('engine.reels');
  const room = Math.floor((worker - 3 * 60_000 - LOCK_GRACE_MS - ENGINE_TIMEOUTS.master) / 60_000);
  for (const wait of [0, 5, 40]) {
    const limits = renderLimits('master', wait);
    const expected = Math.max(0, Math.min(wait, room));
    assert.equal(limits.lockWaitMin, expected, `wait ${wait}`);
    assert.equal(limits.shortened, expected < wait, `wait ${wait}`);
    assert.equal(limits.timeoutMs, ENGINE_TIMEOUTS.master + expected * 60_000 + LOCK_GRACE_MS, `wait ${wait}: a missing ENGINE_TIMEOUTS.master would be NaN`);
    assert.ok(limits.timeoutMs <= worker - 3 * 60_000, `wait ${wait}: ends before the worker's own limit`);
  }
});

test('lock wait through the job: a master run is told the wait and the time limit of its room, and says so when it was shortened (the asserts of jobs-engine-reels.test.js:696-713 for mode master)', real, async (t) => {
  const worker = maxRunFor('engine.reels');
  const room = Math.floor((worker - 3 * 60_000 - LOCK_GRACE_MS - ENGINE_TIMEOUTS.master) / 60_000);
  for (const lockWaitMinutes of [0, 5, 40]) {
    const r = await runner(t);
    await r.job({ settings: settingsWith({ lockWaitMinutes }) });
    const render = r.runs.find((x) => !x.options.dryRun);
    const expected = Math.max(0, Math.min(lockWaitMinutes, room));
    const label = `master, wait ${lockWaitMinutes}`;
    assert.equal(render.options.lockWaitMin, expected, label);
    assert.ok(render.timeoutMs >= ENGINE_TIMEOUTS.master + expected * 60_000 + LOCK_GRACE_MS, `${label}: the render keeps its whole budget after the wait (${render.timeoutMs})`);
    assert.ok(render.timeoutMs <= worker - 3 * 60_000, `${label}: ends before the worker's own limit (${render.timeoutMs})`);
    assert.equal(r.logs.some((l) => /wait for the render lock was shortened/i.test(l.m)), expected < lockWaitMinutes, `${label}: said when, and only when, it was shortened`);
  }
});

test('a master job renders full size with no --preview and the gate on warn, writes make/master.part.mp4, renames it, and answers { mode, reelId, masterFile, bytes, sha256, windows, minutes, gpu }', real, async (t) => {
  const r = await runner(t);
  const result = await r.job();
  const render = r.runs.find((x) => !x.options.dryRun);
  const dry = r.runs.find((x) => x.options.dryRun);
  assert.equal(dry.options.preview, false);
  assert.equal(render.options.preview, false, 'options carry no --preview');
  assert.equal(render.options.gate, 'warn');
  assert.equal(render.options.range, undefined);
  assert.equal(path.basename(render.options.out), 'master.part.mp4');
  assert.equal(path.dirname(render.options.out), r.folder, '<scratch>/<reel id>/make/');
  const master = path.join(r.folder, 'master.mp4');
  assert.equal(fs.existsSync(`${master}.part`), false, 'the .part is renamed');
  assert.equal(await sha256File(master), await sha256File(r.good));
  assert.deepEqual({ ...result, windows: { ...result.windows } }, {
    mode: 'master', reelId: r.entry.reelId, masterFile: 'make/master.mp4', bytes: fs.statSync(master).size, sha256: await sha256File(master),
    windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1.5, gpu: 'd3d11', kit: kitId(),
  });
  assert.deepEqual(r.leftovers(), [], 'the snapshot is gone');
});

test('a master is never filed and has no sound added: no preview file, no filing, no mux (the runner fakes throw if they are called)', real, async (t) => {
  const r = await runner(t);
  await r.job();
  assert.deepEqual(fs.readdirSync(r.folder).sort(), ['master.mp4']);
});

test('makeRoom uses the FULL window size for a master (a drive that fits a preview of the same windows does not fit the master)', real, async (t) => {
  const r = await runner(t);
  r.behave.dry = async () => answer({ windows: { total: 100, cached: 0, rendered: 0 } });
  const full = Math.ceil(2 * 100 * DISK.windowMB.full + DISK.marginMB) + 600; // the windows to make + the video + the margin + the floor, for a job that files nothing
  const err = await rejects(r.job({ _freeMB: () => 2000 }));
  assert.equal(err.code, 'engine_low_disk');
  assert.match(err.message, new RegExp(`2000 MB free, needs (${full}|${full + 1}|${full + 2}) MB`));
  assert.equal(r.runs.filter((x) => !x.options.dryRun).length, 0, 'no render was started');
  const preview = await r.job({ _freeMB: () => 2000 }, { ...r.entry.payload, mode: 'preview' });
  assert.equal(preview.mode, 'preview', 'the same drive and windows fit a preview');
  assert.equal((await r.job({ _freeMB: () => 3000 })).mode, 'master', 'with room for full-size windows the master runs');
});

test('guard (green before and after): a preview job still keeps make/preview.mp4 and answers mode "preview", and nothing is queued from inside a job (a preview finishing queues no master)', real, async (t) => {
  const r = await runner(t);
  const jobs = r.db.get('SELECT COUNT(*) AS n FROM jobs').n;
  const result = await r.job({ db: r.db }, { ...r.entry.payload, mode: 'preview' });
  assert.deepEqual([result.mode, result.previewFile], ['preview', 'make/preview.mp4']);
  assert.equal(r.db.get('SELECT COUNT(*) AS n FROM jobs').n, jobs, 'no job was added');
  assert.equal(r.db.get("SELECT COUNT(*) AS n FROM jobs WHERE json_extract(payload_json, '$.mode') = 'master' AND id != ?", r.entry.job.id).n, 0, 'no master was queued');
});

// ---- failures leave no half-written master ----

test('the engine fails: the job fails, the .part is removed and no master.mp4 stands', real, async (t) => {
  const r = await runner(t);
  r.behave.render = async () => { throw new AppError('engine_render_failed', 'A scene broke.', { status: 500 }); };
  const err = await rejects(r.job());
  assert.equal(err.code, 'engine_render_failed', 'it failed in the engine, not on the mode of the job');
  assert.equal(r.runs.filter((x) => !x.options.dryRun).length, 1, 'the render was started');
  assert.equal(fs.existsSync(path.join(r.folder, 'master.mp4')), false);
  assert.equal(fs.existsSync(path.join(r.folder, 'master.part.mp4')), false);
  assert.deepEqual(r.leftovers(), []);
});

test('the engine dies in the middle of the file: the half-written .part is removed, never renamed', real, async (t) => {
  const r = await runner(t);
  r.behave.render = async (o) => {
    fs.mkdirSync(path.dirname(o.options.out), { recursive: true });
    fs.writeFileSync(o.options.out, Buffer.alloc(500, 9));
    throw new AppError('engine_interrupted', 'The engine stopped.', { status: 500 });
  };
  const err = await rejects(r.job());
  assert.equal(err.code, 'engine_interrupted', 'it failed in the engine, not on the mode of the job');
  assert.equal(r.runs.filter((x) => !x.options.dryRun).length, 1, 'the render was started and wrote its half file');
  assert.deepEqual(fs.existsSync(r.folder) ? fs.readdirSync(r.folder) : [], []);
});

test('a file that is not a full-size silent master (540x960, or with an AAC track) fails the job: no master.mp4, no .part', real, async (t) => {
  for (const kind of ['proxy', 'aac']) {
    const r = await runner(t);
    const bad = await tinyFile(kind);
    r.behave.render = async (o, wrote) => wrote(o.options.out, bad);
    const err = await rejects(r.job());
    assert.notEqual(err.code, 'validation_failed', `${kind}: it failed on the file, not on the mode of the job`);
    assert.equal(r.runs.filter((x) => !x.options.dryRun).length, 1, `${kind}: the render was started and wrote its file`);
    assert.deepEqual(fs.existsSync(r.folder) ? fs.readdirSync(r.folder) : [], [], kind);
  }
});

// ---- how a master is queued, and what a retry does ----

const withPreviewDone = (w, status = 'succeeded') => {
  const preview = queueShotJob(w, { mode: 'preview', status });
  if (status === 'succeeded') finishPreview(w, preview);
  return preview;
};

test('start with { master: true }: one master job, no range, the server\'s disclosure flags, ONE attempt; the preview keeps its six', async (t) => {
  const w = world3d(t);
  const preview = withPreviewDone(w);
  assert.equal(w.db.get('SELECT max_attempts AS n FROM jobs WHERE id = ?', preview.job.id).n, 6);
  const started = startShot(w.ctx, w.shot('s1'), { seconds: 1, master: true });
  assert.equal(started.state, 'queued');
  const row = w.db.get('SELECT * FROM jobs WHERE id = ?', started.job.id);
  const payload = JSON.parse(row.payload_json);
  // review fix (LOW 5): the sha256 and the length of the spec as it stands when the master is queued, so a later start of the same line cannot change what is saved
  const spec = fs.readFileSync(preview.specFile);
  assert.deepEqual(payload, { projectDir: preview.projectDir, specFile: preview.specFile, mode: 'master', contentId: w.item.id, disclosureProfile: DISCLOSURE, specSha256: sha256(spec), specSeconds: JSON.parse(spec.toString('utf8')).duration });
  assert.equal(payload.specSeconds, 1);
  assert.equal(row.max_attempts, 1);
});

test('guard: a preview start records no spec hash or length (its payload keeps its range and nothing new)', async (t) => {
  const w = world3d(t);
  const started = startShot(w.ctx, w.shot('s1'), { seconds: 1 });
  const payload = JSON.parse(w.db.get('SELECT payload_json FROM jobs WHERE id = ?', started.job.id).payload_json);
  assert.deepEqual(Object.keys(payload).sort(), ['contentId', 'disclosureProfile', 'mode', 'projectDir', 'range', 'specFile']);
});

test('the recorded spec hash and length are checked by the job: a sha256 and a positive number, nothing else', (t) => {
  const w = world3d(t);
  const master = queueShotJob(w, { mode: 'master', seconds: 1 });
  const check = (payload) => prepare({ payload, settings: { engineReels: { enabled: true } }, reelsRoot: w.root, _tools: { reelEngineScratchDir: w.scratch }, _env: {} });
  assert.equal(check(master.payload).mode, 'master');
  for (const bad of [{ specSha256: 'abc' }, { specSha256: 'A'.repeat(64) }, { specSeconds: 0 }, { specSeconds: -1 }, { specSeconds: '1' }, { specSeconds: Infinity }]) {
    assert.throws(() => check({ ...master.payload, ...bad }), (err) => err.code === 'validation_failed' && /settings are not valid/.test(err.message), JSON.stringify(bad));
  }
});

test('a master that fails is not run again by itself (attempts 1 of 1); [Try again] queues a new job; a PREVIEW that fails with the same retryable error still goes back to the queue', async (t) => {
  const w = world3d(t);
  withPreviewDone(w);
  const failure = new AppError('engine_busy', 'The reel engine is busy.', { status: 503, retryable: true, details: { retryAfterSec: 120 } });
  const first = startShot(w.ctx, w.shot('s1'), { seconds: 1, master: true });
  assert.equal(claimNext(w.db, 'w', 60_000).id, first.job.id);
  failJob(w.db, first.job.id, failure, { retryable: failure.retryable });
  const failed = w.db.get('SELECT status, attempts, max_attempts FROM jobs WHERE id = ?', first.job.id);
  assert.deepEqual({ ...failed }, { status: 'failed', attempts: 1, max_attempts: 1 });
  const again = startShot(w.ctx, w.shot('s1'), { seconds: 1, master: true });
  assert.notEqual(again.job.id, first.job.id);
  assert.equal(again.state, 'queued');
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE json_extract(payload_json, '$.mode') = 'master'").n, 2);
  const p = queueShotJob(w, { mode: 'preview' });
  w.db.run("UPDATE jobs SET status = 'queued', run_after = ? WHERE id = ?", new Date(0).toISOString(), p.job.id);
  w.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", again.job.id);
  assert.equal(claimNext(w.db, 'w', 60_000).id, p.job.id);
  failJob(w.db, p.job.id, failure, { retryable: failure.retryable });
  assert.equal(w.db.get('SELECT status FROM jobs WHERE id = ?', p.job.id).status, 'queued', 'a preview is retried');
});

// ---- the master route ----

const masterUrl = (w, lineId = 's1') => `/api/content/${w.item.id}/shots/${lineId}/master`;
const jobsOf = (w, mode) => w.db.all("SELECT * FROM jobs WHERE type = 'engine.reels' AND json_extract(payload_json, '$.mode') = ? ORDER BY created_at, rowid", mode);

test('master requested while the line\'s preview job is queued, running or paused: 409 shot_job_exists, "This shot is already being made.", hint "Wait for it to finish."; after the preview succeeded the same request is accepted (R7-4)', async (t) => {
  for (const status of ['queued', 'running', 'paused']) {
    const w = world3d(t);
    setLook(w, 's1', '3d');
    const preview = withPreviewDone(w, status);
    const router = routesOf(w);
    const refused = await callRoute(router, 'POST', masterUrl(w), { versionId: w.version.id });
    assert.equal(refused.status, 409, `${status}: ${JSON.stringify(refused.body)}`);
    assert.deepEqual([refused.body.error.code, refused.body.error.message, refused.body.error.hint], ['shot_job_exists', 'This shot is already being made.', 'Wait for it to finish.'], status);
    assert.equal(jobsOf(w, 'master').length, 0, `${status}: nothing queued`);
    setStatus(w, preview.job.id, 'succeeded');
    finishPreview(w, preview);
    const accepted = await callRoute(router, 'POST', masterUrl(w), { versionId: w.version.id });
    assert.equal(accepted.status, 202, `${status}: ${JSON.stringify(accepted.body)}`);
  }
});

test('master route: 202 { shot, job: { id, status } }; the queued row is a master (no range, one attempt) of this video; the shot is read as the master\'s own state', async (t) => {
  const w = world3d(t);
  setLook(w, 's1', '3d');
  withPreviewDone(w);
  const reply = await callRoute(routesOf(w), 'POST', masterUrl(w), { versionId: w.version.id });
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.deepEqual([reply.body.ok, reply.body.error], [true, null]);
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['job', 'shot']);
  assert.deepEqual(reply.body.data.shot, { lineId: 's1', look: '3d', state: 'queued', position: 1, ahead: [] });
  const [row] = jobsOf(w, 'master');
  assert.deepEqual(reply.body.data.job, { id: row.id, status: 'queued' });
  const payload = JSON.parse(row.payload_json);
  assert.deepEqual([payload.mode, payload.contentId, 'range' in payload, row.max_attempts], ['master', w.item.id, false, 1]);
});

test('master route: a demo step with no proof of its own is 409 capture_required, as Make it again says (review fix, MEDIUM 4); no job is queued', async (t) => {
  const page = { kind: 'page', assetId: 'ast_pdf7', page: { marks: [{ text: 'a page of the demo' }], stamps: [] } };
  const w = world3d(t, {
    mutate: (p) => ({
      ...p,
      scenes: p.scenes.map((s, i) => {
        const { broll: _drop, ...rest } = s;
        return { ...rest, role: i === 0 ? 'hook' : i <= 3 ? 'demo' : 'takeaway', ...(s.id === 's2' || s.id === 's4' ? { broll: page } : {}) };
      }),
    }),
  });
  const proof = path.join(paths.data, 'uploads', 'evidence', 'ast_pdf7.png'); // the page the two steps next to s3 show: a real capture, so the run is a continuous demo
  fs.mkdirSync(path.dirname(proof), { recursive: true });
  fs.writeFileSync(proof, Buffer.from('proof'));
  t.after(() => fs.rmSync(proof, { force: true }));
  w.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, content_id, created_at, meta_json) VALUES ('ast_pdf7', 'page_still', ?, 'proof', 'x', 'owned', 'owned', '[]', ?, ?, '{}')", proof, w.item.id, nowIso());
  // The 3D look is Mix's pick (source "ai"), as in looks-make-evidence.test.js: a look the owner chose himself is "source_check", kept with a warning, for any route.
  const narration = w.narration('s3');
  applyPlan(w.db, { contentId: w.item.id, versionId: w.version.id, entries: [{ lineId: 's3', look: '3d', reason: '', textHash: lineHash(narration), words: wordsOf(narration), rev: 0 }], source: 'ai', actor: 'ai' });
  const router = routesOf(w);
  const board = (await callRoute(router, 'GET', `/api/content/${w.item.id}/make`)).body.data;
  assert.equal(board.lines.find((l) => l.lineId === 's3').evidence.status, 'capture_required', 'the step really has no proof of its own');
  const remake = await callRoute(router, 'POST', `/api/content/${w.item.id}/shots/s3/remake`, { versionId: w.version.id });
  assert.equal(remake.body.error.code, 'capture_required', 'Make it again says so');
  const reply = await callRoute(router, 'POST', masterUrl(w, 's3'), { versionId: w.version.id });
  assert.equal(reply.status, 409, JSON.stringify(reply.body));
  assert.equal(reply.body.error.code, 'capture_required');
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'engine.reels'").n, 0, 'no job, in any mode');
});

test('the spec of a master has the preview\'s length: the route passes the line\'s seconds as the remake route does (R8-3)', async (t) => {
  const w = world3d(t, { presenter: SPLIT });
  setLook(w, 's1', '3d');
  const router = routesOf(w);
  const made = await callRoute(router, 'POST', `/api/content/${w.item.id}/shots/s1/remake`, { versionId: w.version.id });
  assert.equal(made.status, 202, JSON.stringify(made.body));
  const [preview] = jobsOf(w, 'preview');
  const specFile = JSON.parse(preview.payload_json).specFile;
  const previewSeconds = JSON.parse(fs.readFileSync(specFile, 'utf8')).duration;
  assert.ok(previewSeconds > 0);
  setStatus(w, preview.id, 'succeeded');
  const reply = await callRoute(router, 'POST', masterUrl(w), { versionId: w.version.id });
  assert.equal(reply.status, 202, JSON.stringify(reply.body));
  assert.equal(JSON.parse(fs.readFileSync(specFile, 'utf8')).duration, previewSeconds);
});

test('a full engine queue is a wait, not a failure: 200 with shot.state "wait", job null and the queue\'s own words; no job row, no 409 (R7-3, R8-3)', async (t) => {
  const w = world3d(t);
  setLook(w, 's1', '3d');
  withPreviewDone(w);
  for (let i = 0; i < 3; i += 1) enqueue(w.db, { type: 'engine.reels', payload: { projectDir: `p${i}`, specFile: `s${i}`, mode: 'preview', contentId: 'cnt_other' } });
  const reply = await callRoute(routesOf(w), 'POST', masterUrl(w), { versionId: w.version.id });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.deepEqual([reply.body.ok, reply.body.error], [true, null]);
  assert.deepEqual(reply.body.data.shot, { lineId: 's1', look: '3d', state: 'wait', position: null, ahead: [] });
  assert.equal(reply.body.data.job, null);
  assert.deepEqual(reply.body.data.wait, { message: '3 reel jobs are already waiting or running. Wait for one to finish, or stop one, then try again.', fix: 'Wait for a job to finish, or stop one.' });
  assert.equal(jobsOf(w, 'master').length, 0);
});

test('guard (green before and after): master jobs on other lines do not change what Make it again counts: the waiting cap and the remade cap stay as they were', async (t) => {
  const remakeUrl = (w) => `/api/content/${w.item.id}/shots/s1/remake`;
  const waiting = world3d(t, { presenter: SPLIT });
  setLook(waiting, 's1', '3d');
  for (let i = 0; i < WAITING_PER_VIDEO - 1; i += 1) shotJob(waiting.db, { contentId: waiting.item.id, lineId: `x${i}`, look: 'screen', textHash: 'h', status: 'queued' });
  queueShotJob(waiting, { lineId: 's2', mode: 'master', status: 'queued' });
  const first = await callRoute(routesOf(waiting), 'POST', remakeUrl(waiting), { versionId: waiting.version.id });
  assert.equal(first.status, 202, `a queued master is not one of the shots that wait: ${JSON.stringify(first.body)}`);
  const remade = world3d(t, { presenter: SPLIT });
  setLook(remade, 's1', '3d');
  for (let i = 0; i < REMAKES_PER_VIDEO - 1; i += 1) shotJob(remade.db, { contentId: remade.item.id, lineId: `y${i}`, look: 'screen', textHash: 'h', status: 'succeeded', versionId: remade.version.id });
  queueShotJob(remade, { lineId: 's2', mode: 'master', status: 'succeeded' });
  const second = await callRoute(routesOf(remade), 'POST', remakeUrl(remade), { versionId: remade.version.id });
  assert.equal(second.status, 202, `a finished master is not one of the shots made again: ${JSON.stringify(second.body)}`);
});

// ---- the engine routes' views of a master ----

test('engine-reels-support RED: jobSummary of a master row says "master" (not "preview")', async (t) => {
  const w = world3d(t);
  const entry = queueShotJob(w, { mode: 'master' });
  assert.equal(jobSummary(w.db.get('SELECT * FROM jobs WHERE id = ?', entry.job.id)).mode, 'master');
});

test('engine-reels-support RED: jobDetail of a finished master is { windows, minutes, gpu, bytes, masterReady: true } and has no preview URL; a result that is not exactly a master gets neither', real, async (t) => {
  const w = world3d(t);
  const entry = queueShotJob(w, { mode: 'master' });
  const done = await finishMaster(w, entry);
  const view = () => jobDetail(w.db, w.db.get('SELECT * FROM jobs WHERE id = ?', entry.job.id));
  assert.deepEqual({ ...view().result }, { windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null, bytes: done.bytes, masterReady: true });
  for (const [why, change] of [['another file name', { masterFile: 'make/preview.mp4' }], ['a path out of the reel folder', { masterFile: '../make/master.mp4' }], ['an unsafe reel id', { reelId: '../x' }], ['a preview mode', { mode: 'preview' }], ['bytes that are not a size', { bytes: -1 }]]) {
    w.db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify({ mode: 'master', reelId: entry.reelId, masterFile: 'make/master.mp4', bytes: done.bytes, sha256: null, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null, ...change }), entry.job.id);
    const result = view().result;
    assert.equal(result.masterReady, undefined, why);
    assert.equal(result.previewUrl, undefined, why);
  }
});

test('guard (green before and after): a preview row is summarised and shown as before (mode "preview", its preview URL); a row with no mode is a preview; a full row is "full"', (t) => {
  const w = world3d(t);
  const preview = queueShotJob(w, { mode: 'preview' });
  finishPreview(w, preview);
  const row = (id) => w.db.get('SELECT * FROM jobs WHERE id = ?', id);
  assert.equal(jobSummary(row(preview.job.id)).mode, 'preview');
  assert.equal(jobDetail(w.db, row(preview.job.id)).result.previewUrl, `/api/engine-reels/preview/${preview.job.id}`);
  const bare = enqueue(w.db, { type: 'engine.reels', payload: { projectDir: 'x', specFile: 'y' } });
  assert.equal(jobSummary(row(bare.id)).mode, 'preview');
  const full = enqueue(w.db, { type: 'engine.reels', payload: { projectDir: 'x', specFile: 'y', mode: 'full' } });
  assert.equal(jobSummary(row(full.id)).mode, 'full');
});

test('guard (green before and after): the preview route never serves a master job, even when its file is there (404)', real, async (t) => {
  const w = engineRoutes(t);
  const job = enqueue(w.db, { type: 'engine.reels', payload: { projectDir: w.realProject, specFile: w.realSpec, mode: 'master' }, maxAttempts: 1 });
  const file = path.join(w.scratch, w.reelId, 'make', 'master.mp4');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(await tinyFile('master'), file);
  const result = { mode: 'master', reelId: w.reelId, masterFile: 'make/master.mp4', bytes: fs.statSync(file).size, sha256: null, windows: { total: 1, cached: 0, rendered: 1 }, minutes: 1, gpu: null };
  w.db.run("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE id = ?", JSON.stringify(result), job.id);
  const reply = await w.call('GET', `/api/engine-reels/preview/${job.id}`);
  assert.equal(reply.status, 404);
});
