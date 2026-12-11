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

test('the one worker takes any kind of job: a render, a transcription or a post that comes first is ahead too', () => {
  const db = freshDb();
  enqueue(db, { type: 'content.render', payload: { contentId: 'cnt_a' }, runAfter: later(1) });
  enqueue(db, { type: 'takes.transcribe', payload: { contentId: 'cnt_other' }, runAfter: later(2) });
  const mine = shot(db, 'cnt_a', 's1', { runAfter: later(3) });
  assert.deepEqual(queuePosition(db, mine.id), {
    position: 3,
    ahead: [{ type: 'content.render', contentId: 'cnt_a', lineId: null }, { type: 'takes.transcribe', contentId: '', lineId: null }],
  }, 'this video\'s own render is named by video; another video\'s job has no id');
});

test('a running job of any kind holds the worker: it is first, and a job that may not run yet is not ahead of anyone', () => {
  const db = freshDb();
  const render = enqueue(db, { type: 'content.render', payload: { contentId: 'cnt_a' }, runAfter: later(1) });
  const mine = shot(db, 'cnt_a', 's1', { runAfter: later(2) });
  enqueue(db, { type: 'publish.post', payload: { postId: 'p' }, runAfter: new Date(Date.now() + 3_600_000).toISOString() });
  assert.equal(claimNext(db, 'w', 60_000).id, render.id);
  assert.deepEqual(queuePosition(db, mine.id), { position: 2, ahead: [{ type: 'content.render', contentId: 'cnt_a', lineId: null }] });
  assert.equal(queuePosition(db, render.id).position, 1);
});

test('the places are exactly the order the worker takes the jobs, ties and all', () => {
  const db = freshDb();
  const same = later(1);
  const made = [
    enqueue(db, { type: 'shot.render', payload: payload('cnt_a', 's1'), runAfter: same }),
    enqueue(db, { type: 'content.render', payload: { contentId: 'cnt_b' }, runAfter: same }),
    enqueue(db, { type: 'takes.transcribe', payload: { contentId: 'cnt_a' }, runAfter: same, priority: 2 }),
    enqueue(db, { type: 'shot.render', payload: payload('cnt_a', 's2'), runAfter: later(0) }),
    enqueue(db, { type: 'engine.reels', payload: { mode: 'preview' }, runAfter: same }),
    enqueue(db, { type: 'shot.render', payload: payload('cnt_b', 's1'), runAfter: same }),
  ];
  const promised = made.map((j) => [queuePosition(db, j.id).position, j.id]).sort((a, b) => a[0] - b[0]).map(([, id]) => id);
  assert.deepEqual(made.map((j) => queuePosition(db, j.id).position).sort(), [1, 2, 3, 4, 5, 6]);
  const taken = [];
  for (let job = claimNext(db, 'w', 60_000); job; job = claimNext(db, 'w', 60_000)) {
    taken.push(job.id);
    db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
  }
  assert.deepEqual(taken, promised);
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
