// Cancel in the job list and the work on Kaggle (27 Dec 2026). A job of aiclips.*, cloud.* or riso.voice.* only starts, follows or tidies up a run on
// Kaggle: cancelling the job left the run going (its GPU minutes count) and the app put a new job in its place, while the list answered "cancelled".
// So the job list refuses them, as it always did for voice.* and veo.*, and the run's own stop is the one that ends it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { cancelJob, enqueue, fail, getJob } from '../src/jobs/queue.js';
import { cancelClipRun, getClipRun, reviveClipRuns } from '../src/cloud/ai-clips.js';
import { reviveOrphanBatches } from '../src/cloud/batches.js';
import { nowIso } from '../src/core/util.js';

const later = () => new Date(Date.now() + 90_000).toISOString();

function withDb(name, run) {
  const db = freshDb(name);
  try { return run(db); } finally { db.close(); }
}

function clipRunOnKaggle(db, id = 'acr_made_up') {
  db.run("INSERT INTO ai_clip_runs (id, content_id, version_id, engine, model, status, tasks_json, created_at, updated_at) VALUES (?, 'c_made_up', 'v_made_up', 'ltx', 'made-up', 'running', '[]', ?, ?)", id, nowIso(), nowIso());
  return id;
}

const refused = (db, id) => assert.throws(() => cancelJob(db, id), (e) => {
  assert.equal(e.status, 409);
  assert.equal(e.code, 'conflict');
  assert.match(e.message, /[a-z]\.$/, 'a whole sentence');
  assert.doesNotMatch(e.message, /[\u2013\u2014]/, 'no long dash');
  return true;
});

test('AI clips: the next look at a run cannot be "cancelled" while the run goes on; the run\'s own stop ends it and cleans up at once', () => withDb('cancel-clips', (db) => {
  const runId = clipRunOnKaggle(db);
  const look = enqueue(db, { type: 'aiclips.poll', payload: { runId }, runAfter: later(), maxAttempts: 1 });
  refused(db, look.id);
  assert.equal(getJob(db, look.id).status, 'queued', 'the row says what is true: the app still follows the run');
  assert.equal(getClipRun(db, runId).status, 'running');
  assert.equal(reviveClipRuns(db), 0, 'and no second look was needed in its place');

  assert.equal(cancelClipRun(db, runId).status, 'cancelled');
  const due = db.all("SELECT payload_json FROM jobs WHERE type = 'aiclips.poll' AND status = 'queued' AND run_after <= ?", new Date(Date.now() + 1000).toISOString());
  assert.deepEqual(due.map((j) => JSON.parse(j.payload_json)), [{ runId }], 'a job is due now that stops the notebook and deletes its files');
}));

test('cloud renders: neither the upload that waits nor the next look can be "cancelled": the app would only put a new one in its place', () => withDb('cancel-batches', (db) => {
  for (const [id, status, type] of [['cb_waits', 'collecting', 'cloud.dispatch'], ['cb_runs', 'running', 'cloud.poll']]) {
    db.run("INSERT INTO cloud_batches (id, provider, status, content_ids_json, created_at, updated_at) VALUES (?, 'kaggle', ?, '[\"c_made_up\"]', ?, ?)", id, status, nowIso(), nowIso());
    const job = enqueue(db, { type, payload: { batchId: id }, runAfter: later() });
    refused(db, job.id);
    assert.equal(getJob(db, job.id).status, 'queued', type);
  }
  assert.equal(reviveOrphanBatches(db), 0);
}));

test('it is refused whatever the row says: waiting, paused or failed, for every job that belongs to a run on Kaggle', () => withDb('cancel-phases', (db) => {
  for (const type of ['aiclips.dispatch', 'aiclips.poll', 'cloud.dispatch', 'cloud.poll', 'riso.voice.dispatch', 'riso.voice.poll', 'riso.voice.collect', 'voice.poll', 'veo.poll']) {
    for (const [phase, put] of [['queued', () => {}], ['paused', (id) => fail(db, id, new Error('x'), { paused: true })], ['failed', (id) => fail(db, id, new Error('x'))]]) {
      const { id } = enqueue(db, { type, payload: { runId: 'made_up' } });
      put(id);
      assert.throws(() => cancelJob(db, id), (e) => e.status === 409, `${type} ${phase}`);
      assert.equal(getJob(db, id).status, phase, `${type} ${phase}: the row is left as it was`);
    }
  }
}));

test('each refusal says where the work is really stopped, or that it ends by itself', () => withDb('cancel-words', (db) => {
  const said = (type) => { try { cancelJob(db, enqueue(db, { type }).id); } catch (e) { return e.message; } return ''; };
  assert.match(said('aiclips.poll'), /AI clips/);
  assert.match(said('cloud.poll'), /ends by itself/);
  assert.match(said('riso.voice.poll'), /Riso/);
}));

test('work that waits on this laptop is still cancelled from the list, the other Riso steps too', () => withDb('cancel-local', (db) => {
  for (const type of ['content.render', 'takes.transcribe', 'riso.render', 'riso.stills', 'engine.reels', 'publish.post', 'planning.autodraft']) {
    assert.equal(cancelJob(db, enqueue(db, { type }).id).status, 'cancelled', type);
  }
}));
