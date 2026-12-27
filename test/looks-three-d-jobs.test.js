// P1D D7 round 3: which engine.reels jobs are the 3D shots of a video. Only a PREVIEW or a MASTER job (P06 S4a) whose spec folder is exactly
// <reels folder>/_shots/<video id>/<line id> counts; a job that merely ends in the same two folder names does not.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { cancelJob, enqueue } from '../src/jobs/queue.js';
import { startShot } from '../src/looks/shot-render.js';
import * as jobsModule from '../src/looks/three-d-jobs.js'; // a namespace: a missing export fails its own test, not the whole file
import { setupScript } from './looks-make-helpers.js';
import { queueShotJob, setStatus, world3d } from './looks-master-helpers.js';

const { threeDJobs } = jobsModule;

function world(t) {
  const f = setupScript();
  const base = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'jobs-3d-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
  const root = path.join(base, 'reels');
  fs.mkdirSync(root);
  return { ...f, base, root, real: fs.realpathSync.native(root) };
}

const queue = (db, projectDir, extra = {}) => enqueue(db, {
  type: 'engine.reels', payload: { projectDir, specFile: path.join(projectDir, 'a.spec.json'), mode: 'preview', ...extra },
});

test('a preview job in <root>/_shots/<video>/<line> is a 3D job of that video', (t) => {
  const w = world(t);
  const projectDir = path.join(w.real, '_shots', w.item.id, 's1');
  const job = queue(w.db, projectDir, { contentId: w.item.id });
  const found = threeDJobs(w.db, w.item.id, { root: w.root });
  assert.deepEqual(found.map((j) => [j.row.id, j.lineId, j.specName]), [[job.id, 's1', 'a.spec.json']]);
  assert.ok(Object.isFrozen(found));
});

test('a job under another folder that ends in _shots/<video>/<line> is not counted or shown', (t) => {
  const w = world(t);
  queue(w.db, path.join(w.real, 'other', '_shots', w.item.id, 's1'), { contentId: w.item.id });
  queue(w.db, path.join(w.base, 'elsewhere', '_shots', w.item.id, 's1'), { contentId: w.item.id });
  assert.deepEqual(threeDJobs(w.db, w.item.id, { root: w.root }), []);
});

test('a job deeper than the line folder, or on the folder of the root itself, is not counted', (t) => {
  const w = world(t);
  queue(w.db, path.join(w.real, '_shots', w.item.id, 's1', 'deeper'), { contentId: w.item.id });
  queue(w.db, path.join(w.real, '_shots', w.item.id), { contentId: w.item.id });
  assert.deepEqual(threeDJobs(w.db, w.item.id, { root: w.root }), []);
});

test('only a PREVIEW or a MASTER job counts: a full render or a job with no mode is not a 3D shot', (t) => {
  const w = world(t);
  const projectDir = path.join(w.real, '_shots', w.item.id, 's1');
  queue(w.db, projectDir, { contentId: w.item.id, mode: 'full' });
  queue(w.db, projectDir, { contentId: w.item.id, mode: undefined });
  assert.deepEqual(threeDJobs(w.db, w.item.id, { root: w.root }), []);
});

test('another video, and a job whose payload is not JSON, are skipped without an error', (t) => {
  const w = world(t);
  const mine = path.join(w.real, '_shots', w.item.id, 's1');
  queue(w.db, path.join(w.real, '_shots', 'cnt_other', 's1'), { contentId: 'cnt_other' });
  const broken = queue(w.db, mine, { contentId: w.item.id });
  w.db.run('UPDATE jobs SET payload_json = ? WHERE id = ?', '{not json', broken.id);
  const good = queue(w.db, mine, { contentId: w.item.id });
  assert.deepEqual(threeDJobs(w.db, w.item.id, { root: w.root }).map((j) => j.row.id), [good.id]);
});

test('the reels folder is read from the same setting the shot writer uses when no root is given', (t) => {
  const w = world(t);
  const before = process.env.ASM_REELS_PROJECTS_ROOT;
  process.env.ASM_REELS_PROJECTS_ROOT = w.root;
  t.after(() => {
    if (before === undefined) delete process.env.ASM_REELS_PROJECTS_ROOT;
    else process.env.ASM_REELS_PROJECTS_ROOT = before;
  });
  queue(w.db, path.join(w.real, '_shots', w.item.id, 's1'), { contentId: w.item.id });
  assert.equal(threeDJobs(w.db, w.item.id).length, 1);
});

test('a reels folder that is not there yet counts nothing and does not throw', (t) => {
  const w = world(t);
  queue(w.db, path.join(w.real, '_shots', w.item.id, 's1'), { contentId: w.item.id });
  assert.deepEqual(threeDJobs(w.db, w.item.id, { root: path.join(w.base, 'nowhere') }), []);
  assert.deepEqual(threeDJobs(w.db, w.item.id, { root: '' }), []);
});

// ---- S4a (C1): a master job is a 3D job of its line, and each row says which mode it is ------------------------------------------------------------
// `threeDJobs` items gain `mode` ('preview' | 'master'); a full render and a job with no mode still do not count (the test at the top stays as it is).

test('a MASTER job in <root>/_shots/<video>/<line> is a 3D job of that video, newest first, and every found job carries its mode', (t) => {
  const w = world(t);
  const projectDir = path.join(w.real, '_shots', w.item.id, 's1');
  const preview = queue(w.db, projectDir, { contentId: w.item.id });
  const master = queue(w.db, projectDir, { contentId: w.item.id, mode: 'master' });
  queue(w.db, projectDir, { contentId: w.item.id, mode: 'full' });
  queue(w.db, projectDir, { contentId: w.item.id, mode: undefined });
  w.db.run('UPDATE jobs SET created_at = ? WHERE id = ?', new Date(Date.now() + 60_000).toISOString(), master.id); // the master is the newest, whatever the clock tick
  const found = threeDJobs(w.db, w.item.id, { root: w.root });
  assert.deepEqual(found.map((j) => [j.row.id, j.lineId, j.specName, j.mode]), [[master.id, 's1', 'a.spec.json', 'master'], [preview.id, 's1', 'a.spec.json', 'preview']]);
  assert.ok(Object.isFrozen(found));
  assert.ok(found.every((j) => Object.isFrozen(j)));
});

test('guard (green before only because masters are not counted yet; must stay green): a master job follows the same folder rules as a preview: another folder, a deeper folder, the root itself, another video', (t) => {
  const w = world(t);
  queue(w.db, path.join(w.real, 'other', '_shots', w.item.id, 's1'), { contentId: w.item.id, mode: 'master' });
  queue(w.db, path.join(w.base, 'elsewhere', '_shots', w.item.id, 's1'), { contentId: w.item.id, mode: 'master' });
  queue(w.db, path.join(w.real, '_shots', w.item.id, 's1', 'deeper'), { contentId: w.item.id, mode: 'master' });
  queue(w.db, path.join(w.real, '_shots', w.item.id), { contentId: w.item.id, mode: 'master' });
  queue(w.db, path.join(w.real, '_shots', 'cnt_other', 's1'), { contentId: 'cnt_other', mode: 'master' });
  assert.deepEqual(threeDJobs(w.db, w.item.id, { root: w.root }), []);
});

// ---- the rollback guard: a master job must be seen until it is gone, because the older app cannot read its payload ------------------------------------

const idsOf = (list) => list.map((j) => j.id ?? j.row?.id).sort();

test('activeMasterJobs(db) lists the master jobs that are queued, running or paused, and no preview, no full render, no finished or cancelled master', (t) => {
  const w = world(t);
  const at = (name) => path.join(w.real, '_shots', w.item.id, name);
  const queued = queue(w.db, at('s1'), { contentId: w.item.id, mode: 'master' });
  const running = queue(w.db, at('s2'), { contentId: w.item.id, mode: 'master' });
  const paused = queue(w.db, at('s3'), { contentId: w.item.id, mode: 'master' });
  w.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", running.id);
  w.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", paused.id);
  for (const status of ['succeeded', 'failed', 'cancelled']) {
    const done = queue(w.db, at(`done-${status}`), { contentId: w.item.id, mode: 'master' });
    w.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, done.id);
  }
  queue(w.db, at('p1'), { contentId: w.item.id });
  queue(w.db, at('f1'), { contentId: w.item.id, mode: 'full' });
  assert.equal(typeof jobsModule.activeMasterJobs, 'function', 'activeMasterJobs is exported by src/looks/three-d-jobs.js');
  assert.deepEqual(idsOf(jobsModule.activeMasterJobs(w.db)), [queued.id, running.id, paused.id].sort());
});

test('activeMasterJobs(db) is empty with no master, and gives the job back only until it is cancelled', (t) => {
  const w = world(t);
  assert.equal(typeof jobsModule.activeMasterJobs, 'function', 'activeMasterJobs is exported by src/looks/three-d-jobs.js');
  assert.deepEqual(jobsModule.activeMasterJobs(w.db), []);
  const master = queue(w.db, path.join(w.real, '_shots', w.item.id, 's1'), { contentId: w.item.id, mode: 'master' });
  assert.deepEqual(idsOf(jobsModule.activeMasterJobs(w.db)), [master.id]);
  cancelJob(w.db, master.id);
  assert.deepEqual(jobsModule.activeMasterJobs(w.db), []);
});

test('rollback: the engine job\'s payload of the build before master (a copy of its schema, mode "preview" | "full") refuses a master job the app queues, and the guard still returns that job', (t) => {
  const oldPayload = z.object({
    projectDir: z.string().min(1).max(500),
    specFile: z.string().min(1).max(500),
    mode: z.enum(['preview', 'full']),
    importFile: z.string().min(1).max(500).optional(),
    contentId: z.string().min(1).max(80).nullish(),
    disclosureProfile: z.object({ syntheticPresenter: z.boolean().optional(), aiTwin: z.boolean().optional(), syntheticVoice: z.boolean().optional(), animated: z.boolean().optional() }).strict().nullish(),
    range: z.object({ start: z.number().finite().min(0), end: z.number().finite().min(0) }).strict().optional(),
  }).strict();
  const w = world3d(t);
  const preview = queueShotJob(w, { mode: 'preview', status: 'succeeded' });
  assert.equal(oldPayload.safeParse(preview.payload).success, true, 'the copy of the old schema takes a preview payload');
  const started = startShot(w.ctx, w.shot('s1'), { seconds: 1, master: true });
  const payload = JSON.parse(w.db.get('SELECT payload_json FROM jobs WHERE id = ?', started.job.id).payload_json);
  assert.equal(payload.mode, 'master');
  assert.equal(oldPayload.safeParse(payload).success, false, 'an older build cannot read a master job');
  assert.equal(typeof jobsModule.activeMasterJobs, 'function', 'activeMasterJobs is exported by src/looks/three-d-jobs.js');
  assert.deepEqual(idsOf(jobsModule.activeMasterJobs(w.db)), [started.job.id], 'the guard names it');
  setStatus(w, started.job.id, 'cancelled');
  assert.deepEqual(jobsModule.activeMasterJobs(w.db), []);
});

test('an object shot has its own spec name, which reads back as that choice', () => {
  assert.equal(jobsModule.specNameOf('abc123', 'object'), 'abc123.object.spec.json');
  assert.deepEqual(jobsModule.choiceOfName('abc123.object.spec.json'), { textHash: 'abc123', action: 'object', key: null });
  assert.equal(jobsModule.TEMPLATES.object, 'model3d');
});

test('a saved shot counts only for the choice it shows: an object is not the word, and the word is not an object', async () => {
  const { savedFor } = await import('../src/looks/three-d-rows.js');
  const made = (template) => ({ shot: { origin: { route: '3d-kit', template } } });
  const [word, repair, object] = [made('hero3d'), made('repair3d'), made('model3d')];
  const list = [object, repair, word];
  assert.equal(savedFor(list, 'object'), object);
  assert.equal(savedFor(list, 'repair'), repair);
  assert.equal(savedFor(list, 'word'), word);
  assert.equal(savedFor([object], 'word'), undefined);
});
