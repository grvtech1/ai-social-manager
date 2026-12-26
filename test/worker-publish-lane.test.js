// W0.4 F1: a reserved publish lane. On 12 Nov a 44 min script job held the one worker while three posts came due: they started
// 32 min late and were missed by 2 minutes. A due publish must never wait for a long job of another kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { claimNext, enqueue } from '../src/jobs/queue.js';
import { workerHealth } from '../src/jobs/worker.js';
import { createWorkerWithPublishLane, PUBLISH_LANE_TYPES } from '../src/jobs/publish-lane.js';

const quiet = { info() {}, warn() {}, error() {} };

/** A fake clock the idle waits move forward by exactly what they ask: the 2 s poll takes a few ms, and no wake is ever seen. */
function fakeTime() {
  let t = 1_000_000_000;
  return { clock: () => t, wait: async (ms) => { t += ms; await new Promise((r) => setTimeout(r, 5)); } };
}

async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('claimNext with types takes only those types', () => {
  const db = freshDb();
  enqueue(db, { type: 'content.script', priority: 0 });
  const publish = enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'p1' } });
  assert.equal(claimNext(db, 'w', 60_000, new Date(), { types: ['publish.post'] }).id, publish.id);
  assert.equal(claimNext(db, 'w', 60_000, new Date(), { types: ['publish.post'] }), null, 'the script job is not a publish type');
});

test('claimNext with excludeTypes never returns a publish type', () => {
  const db = freshDb();
  enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'p1' } });
  assert.equal(claimNext(db, 'w', 60_000, new Date(), { excludeTypes: PUBLISH_LANE_TYPES }), null);
  const script = enqueue(db, { type: 'content.script' });
  assert.equal(claimNext(db, 'w', 60_000, new Date(), { excludeTypes: PUBLISH_LANE_TYPES }).id, script.id);
});

test('claimNext without options behaves as before (any type, highest priority first)', () => {
  const db = freshDb();
  enqueue(db, { type: 'content.script' });
  const publish = enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'p1' } });
  assert.equal(claimNext(db, 'w', 60_000).id, publish.id);
});

test('a due publish starts while another job is running', async () => {
  const db = freshDb();
  let release;
  const gate = new Promise((r) => { release = r; });
  const seen = { scriptStarted: false, scriptFinished: false, publishStarted: false, scriptFinishedAtPublishStart: null };
  const handlers = {
    'content.script': async () => { seen.scriptStarted = true; await gate; seen.scriptFinished = true; return { ok: true }; },
    'publish.post': async () => { seen.publishStarted = true; seen.scriptFinishedAtPublishStart = seen.scriptFinished; return { ok: true }; },
  };
  const worker = createWorkerWithPublishLane({ db, handlers, log: quiet, ...fakeTime() });
  enqueue(db, { type: 'content.script' });
  worker.start();
  try {
    await until(() => seen.scriptStarted);
    // The script job holds the main worker now; a publish falls due.
    enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'p1' } });
    await until(() => seen.publishStarted);
    assert.equal(seen.scriptFinishedAtPublishStart, false, 'the publish ran before the script job finished');
  } finally {
    release();
    await worker.stop(2000);
  }
});

test('the main worker never takes a publish job, even when the lane is busy', async () => {
  const db = freshDb();
  let release;
  const gate = new Promise((r) => { release = r; });
  const started = [];
  const handlers = {
    'publish.post': async (p) => { started.push(p.postId); await gate; return { ok: true }; },
  };
  const worker = createWorkerWithPublishLane({ db, handlers, log: quiet, ...fakeTime() });
  enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'a' } });
  enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'b' } });
  worker.start();
  try {
    await until(() => started.length === 1);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(started.length, 1, 'publishes run one at a time: the second waits for the lane');
    assert.equal(worker.liveJobIds().length, 1);
  } finally {
    release();
    await worker.stop(2000);
  }
});

test('requestCancel and liveJobIds cover both workers', async () => {
  const db = freshDb();
  let release;
  const gate = new Promise((r) => { release = r; });
  let publishRunning = false;
  const handlers = { 'publish.post': async () => { publishRunning = true; await gate; } };
  const worker = createWorkerWithPublishLane({ db, handlers, log: quiet, ...fakeTime() });
  const job = enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'a' } });
  worker.start();
  try {
    await until(() => publishRunning);
    assert.deepEqual(worker.liveJobIds(), [job.id]);
    assert.equal(worker.requestCancel(job.id), true);
    assert.equal(worker.requestCancel('job_unknown'), false);
  } finally {
    release();
    await worker.stop(2000);
  }
});

test('worker health reports a stopped publish lane', () => {
  const now = 10_000_000;
  const ok = { running: true, current: null, lastLoopAt: now - 1000 };
  assert.equal(workerHealth({ ...ok, lane: { ...ok } }, now).ok, true);
  const stalled = workerHealth({ ...ok, lane: { running: true, current: null, lastLoopAt: now - 4 * 60_000 } }, now);
  assert.equal(stalled.ok, false);
  assert.match(stalled.problem, /Publishing lane/);
  assert.equal(workerHealth({ ...ok }, now).ok, true, 'a status without a lane is judged as before');
});

// app-core finding 13: a viewer who wrote the keyword, a reply he approved and a picture post waited behind a render (up to
// 150 min). They have a third small worker: one of them at a time, never in the publish lane.
test('replies, keyword DMs and picture posts run while a video renders, one at a time', async () => {
  const db = freshDb();
  let release;
  const gate = new Promise((r) => { release = r; });
  let releaseDm;
  const dmGate = new Promise((r) => { releaseDm = r; });
  const started = [];
  const run = (name, wait) => async () => { started.push(name); await wait; return { ok: true }; };
  const handlers = {
    'content.render': run('render', gate),
    'community.keyword_dm': run('dm', dmGate),
    'community.send_reply': run('reply'),
    'imagepost.publish': run('pictures'),
    'imagepost.publish_facebook': run('pictures-facebook'),
    'publish.post': run('publish'),
  };
  const worker = createWorkerWithPublishLane({ db, handlers, log: quiet, ...fakeTime() });
  enqueue(db, { type: 'content.render', priority: 20 });
  worker.start();
  try {
    await until(() => started.includes('render'));
    const dm = enqueue(db, { type: 'community.keyword_dm', priority: 9 });
    await until(() => started.includes('dm'));
    assert.ok(worker.liveJobIds().includes(dm.id));
    for (const type of ['community.send_reply', 'imagepost.publish', 'imagepost.publish_facebook']) enqueue(db, { type, priority: 5 });
    enqueue(db, { type: 'publish.post', priority: 10, payload: { postId: 'p1' } });
    await until(() => started.includes('publish'));
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(started, ['render', 'dm', 'publish'], 'a due publish does not wait for the DM run; the rest take their turn after it');
    releaseDm();
    await until(() => started.length === 6);
    assert.deepEqual(started.slice(3).sort(), ['pictures', 'pictures-facebook', 'reply']);
  } finally {
    release();
    releaseDm();
    await worker.stop(2000);
  }
});

test('worker health reports a stopped replies lane', () => {
  const now = 10_000_000;
  const ok = { running: true, current: null, lastLoopAt: now - 1000 };
  const stalled = workerHealth({ ...ok, lane: { ...ok }, side: { running: true, current: null, lastLoopAt: now - 4 * 60_000 } }, now);
  assert.equal(stalled.ok, false);
  assert.match(stalled.problem, /^Replies and picture posts: /);
});
