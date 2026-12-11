// P1D D7 round 3: which engine.reels jobs are the 3D shots of a video. Only a PREVIEW job whose spec folder is exactly
// <reels folder>/_shots/<video id>/<line id> counts; a job that merely ends in the same two folder names does not.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { enqueue } from '../src/jobs/queue.js';
import { threeDJobs } from '../src/looks/three-d-jobs.js';
import { setupScript } from './looks-make-helpers.js';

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

test('only a PREVIEW job counts: a full render or a job with no mode is not a 3D shot', (t) => {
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
