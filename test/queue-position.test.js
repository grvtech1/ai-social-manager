// P1D D3: where a shot job stands in the one worker's queue (src/jobs/queue-position.js). Running first, then the queue in the
// order the worker takes jobs; a paused job holds no place; another video's jobs are "a job", their ids stay out of the answer.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { claimNext, enqueue, fail } from '../src/jobs/queue.js';
import { queuePosition } from '../src/jobs/queue-position.js';

const payload = (contentId, lineId) => ({ contentId, versionId: 'ver_1', lineId, look: 'screen', textHash: 'h' });
const shot = (db, contentId, lineId, extra = {}) => enqueue(db, { type: 'shot.render', payload: payload(contentId, lineId), ...extra });
const later = (n) => new Date(Date.now() - 60_000 + n * 1000).toISOString();

test('the first job of an empty queue is number 1 with nobody ahead', () => {
  const db = freshDb();
  const job = shot(db, 'cnt_a', 's1');
  assert.deepEqual(queuePosition(db, job.id), { position: 1, ahead: [] });
});

test('queued jobs wait in the order they were made; each one names who is ahead', () => {
  const db = freshDb();
  const a = shot(db, 'cnt_a', 's1', { runAfter: later(1) });
  const b = shot(db, 'cnt_a', 's2', { runAfter: later(2) });
  const c = shot(db, 'cnt_a', 's3', { runAfter: later(3) });
  assert.deepEqual(queuePosition(db, a.id), { position: 1, ahead: [] });
  assert.deepEqual(queuePosition(db, b.id), { position: 2, ahead: [{ type: 'shot.render', contentId: 'cnt_a', lineId: 's1' }] });
  assert.deepEqual(queuePosition(db, c.id).ahead.map((x) => x.lineId), ['s1', 's2']);
});

test('the job that is running comes first, whatever it was queued after', () => {
  const db = freshDb();
  const a = shot(db, 'cnt_a', 's1', { runAfter: later(1) });
  const b = shot(db, 'cnt_a', 's2', { runAfter: later(2), priority: 5 });
  const running = claimNext(db, 'w1', 60_000); // takes b: priority first
  assert.equal(running.id, b.id);
  assert.deepEqual(queuePosition(db, b.id), { position: 1, ahead: [] });
  assert.deepEqual(queuePosition(db, a.id), { position: 2, ahead: [{ type: 'shot.render', contentId: 'cnt_a', lineId: 's2' }] });
});

test('a job of a higher priority is ahead of an older one, as the worker will take it', () => {
  const db = freshDb();
  const old = shot(db, 'cnt_a', 's1', { runAfter: later(1) });
  const urgent = shot(db, 'cnt_a', 's2', { runAfter: later(5), priority: 3 });
  assert.equal(queuePosition(db, urgent.id).position, 1);
  assert.equal(queuePosition(db, old.id).position, 2);
});

test('two videos share the queue: the other video is "a job", with no id of its own', () => {
  const db = freshDb();
  shot(db, 'cnt_other', 's1', { runAfter: later(1) });
  const mine = shot(db, 'cnt_a', 's1', { runAfter: later(2) });
  const reply = queuePosition(db, mine.id);
  assert.equal(reply.position, 2);
  assert.deepEqual(reply.ahead, [{ type: 'shot.render', contentId: '', lineId: null }]);
});

test('a 3D preview of the same worker is ahead too, without a video or line', () => {
  const db = freshDb();
  enqueue(db, { type: 'engine.reels', payload: { mode: 'preview', projectDir: 'x' }, runAfter: later(1) });
  const mine = shot(db, 'cnt_a', 's1', { runAfter: later(2) });
  assert.deepEqual(queuePosition(db, mine.id).ahead, [{ type: 'engine.reels', contentId: '', lineId: null }]);
});

test('jobs of other kinds (a post, a render) are not counted', () => {
  const db = freshDb();
  enqueue(db, { type: 'content.render', payload: { contentId: 'cnt_a' }, runAfter: later(1) });
  const mine = shot(db, 'cnt_a', 's1', { runAfter: later(2) });
  assert.deepEqual(queuePosition(db, mine.id), { position: 1, ahead: [] });
});

test('a paused job holds no place and is nobody\'s "ahead"', () => {
  const db = freshDb();
  const a = shot(db, 'cnt_a', 's1', { runAfter: later(1) });
  const b = shot(db, 'cnt_a', 's2', { runAfter: later(2) });
  claimNext(db, 'w1', 60_000);
  fail(db, a.id, new Error('D: is out'), { paused: true });
  assert.deepEqual(queuePosition(db, a.id), { position: null, ahead: [] });
  assert.deepEqual(queuePosition(db, b.id), { position: 1, ahead: [] });
});

test('a finished, unknown or odd id has no place', () => {
  const db = freshDb();
  const a = shot(db, 'cnt_a', 's1');
  claimNext(db, 'w1', 60_000);
  db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", a.id);
  for (const id of [a.id, 'job_nope', '', null, undefined, 42]) assert.deepEqual(queuePosition(db, id), { position: null, ahead: [] }, String(id));
});

test('the answer is frozen: nothing can change it afterwards', () => {
  const db = freshDb();
  shot(db, 'cnt_a', 's1', { runAfter: later(1) });
  const mine = shot(db, 'cnt_a', 's2', { runAfter: later(2) });
  const reply = queuePosition(db, mine.id);
  assert.ok(Object.isFrozen(reply) && Object.isFrozen(reply.ahead) && Object.isFrozen(reply.ahead[0]));
});
