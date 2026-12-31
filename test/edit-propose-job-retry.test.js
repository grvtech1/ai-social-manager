// R5 P3 hardening (Opus review, MUST FIX 1): POST /api/jobs/:id/retry must not re-run a propose job. A retry skipped the
// one-running-job-per-video check and the hourly count (created_at does not change), so a failed job A plus a new job B
// ran together, and cancel-then-retry looped free-Gemini calls. The retry is refused for this job type, and the two guards
// no longer depend on the idempotency key or on created_at alone.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-retry.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { registerCore } from '../src/web/api-core.js';
import { MAX_PER_HOUR, requestProposal } from '../src/content/edit-propose/job.js';
import { cancelJob, claimNext, complete, enqueue, fail, getJob, retryJob } from '../src/jobs/queue.js';
import { jobFixture, shown } from './edit-propose-job-helpers.js';

const ASK_AGAIN = 'Press Ask for suggestions again';
const ask = (f, request = 'cut the slips in point 2') => requestProposal(f.db, settingsFor(f.db), f.contentId, { request, attempt: 1, seen: shown(f) });
const states = (f) => f.db.all("SELECT id, status FROM jobs WHERE type = 'content.edit_propose' ORDER BY rowid").map((j) => j.status);
const retryRoute = (db) => {
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  const quiet = { info() {}, warn() {}, error() {}, child() { return quiet; } };
  registerCore(router, { db, secrets: null, getSettings: () => settingsFor(db), worker: { status: () => ({}) }, log: quiet });
  const res = { writeHead: () => {}, end: () => {} };
  return (id, viaPhone = false) => routes['post /api/jobs/:id/retry']({ viaPhone }, res, { id });
};
const refusedAsk = (e) => e.status === 409 && e.message === ASK_AGAIN;

test('a failed propose job cannot be retried: plain message, the job stays failed', () => {
  const f = jobFixture();
  const { jobId } = ask(f);
  claimNext(f.db, 'w', 60_000);
  fail(f.db, jobId, new Error('The free AI did not answer clearly. Try again.'));
  assert.throws(() => retryJob(f.db, jobId), refusedAsk);
  assert.throws(() => retryRoute(f.db)(jobId), refusedAsk, 'the route says the same');
  assert.equal(getJob(f.db, jobId).status, 'failed');
});

test('a cancelled propose job cannot be retried either', () => {
  const f = jobFixture();
  const { jobId } = ask(f);
  cancelJob(f.db, jobId);
  assert.equal(getJob(f.db, jobId).status, 'cancelled');
  assert.throws(() => retryJob(f.db, jobId), refusedAsk);
  assert.throws(() => retryRoute(f.db)(jobId), refusedAsk);
  assert.equal(getJob(f.db, jobId).status, 'cancelled');
});

test('a paused propose job cannot be retried either', () => {
  const f = jobFixture();
  const { jobId } = ask(f);
  claimNext(f.db, 'w', 60_000);
  fail(f.db, jobId, new Error('budget'), { paused: true });
  assert.throws(() => retryJob(f.db, jobId), refusedAsk);
});

test('the reviewer\'s exploit: ask (A fails), ask again (B runs), retry A is refused, so only B runs; cancel-then-retry loops queue nothing', () => {
  const f = jobFixture();
  const a = ask(f);
  claimNext(f.db, 'w', 60_000);
  fail(f.db, a.jobId, new Error('The free AI could not be reached right now.'));
  const b = ask(f, 'cut the slips in point 3');
  assert.notEqual(b.jobId, a.jobId);
  claimNext(f.db, 'w', 60_000); // B runs and holds the idempotency key
  assert.throws(() => retryRoute(f.db)(a.jobId), refusedAsk);
  assert.deepEqual(states(f), ['failed', 'running'], 'A did not come back');
  cancelJob(f.db, a.jobId); // a failed job may be cancelled; it must not come back from there either
  for (let i = 0; i < 25; i += 1) assert.throws(() => retryJob(f.db, a.jobId), refusedAsk);
  assert.deepEqual(states(f), ['cancelled', 'running'], 'nothing was queued by the loop');
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM job_events WHERE message = 'manual retry'").n, 0);
});

test('the guards hold without the idempotency key: a propose job of this video that is queued or running is handed back', () => {
  const f = jobFixture();
  const a = ask(f);
  claimNext(f.db, 'w', 60_000);
  complete(f.db, a.jobId, { items: [] });
  f.db.run("UPDATE jobs SET idempotency_key = NULL, status = 'running' WHERE id = ?", a.jobId); // a row that came back some other way, with no key
  const again = ask(f);
  assert.equal(again.alreadyRunning, true);
  assert.equal(again.jobId, a.jobId);
  assert.deepEqual(states(f), ['running'], 'no second job');
});

test('the hourly count follows when a job ran, not only when it was created', () => {
  const f = jobFixture();
  const old = new Date(Date.now() - 3 * 3600_000).toISOString();
  const now = new Date().toISOString();
  for (let i = 0; i < MAX_PER_HOUR; i += 1) {
    const job = enqueue(f.db, { type: 'content.edit_propose', payload: { contentId: f.contentId, request: `cut ${i}`, attempt: 1 }, maxAttempts: 1 });
    f.db.run("UPDATE jobs SET status = 'failed', created_at = ?, started_at = ?, finished_at = ? WHERE id = ?", old, now, now, job.id);
  }
  assert.throws(() => ask(f), (e) => e.status === 429 && e.code === 'suggest_rate_limited');
  f.db.run("UPDATE jobs SET started_at = ? WHERE type = 'content.edit_propose'", old);
  assert.equal(ask(f).alreadyRunning, false, 'when none ran in the last hour it works again');
});

test('another video has its own running job and its own count', () => {
  const f = jobFixture();
  const other = jobFixture();
  const a = ask(f);
  const b = requestProposal(other.db, settingsFor(other.db), other.contentId, { request: 'cut the slips in point 2', attempt: 1, seen: shown(other) });
  assert.equal(b.alreadyRunning, false);
  assert.notEqual(a.jobId, b.jobId);
});

test('other job types are retried as before; publishing is still refused with its own words', () => {
  const db = freshDb();
  const chat = enqueue(db, { type: 'content.edit_chat', payload: { contentId: 'cnt_1' } });
  db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", chat.id);
  assert.equal(retryJob(db, chat.id).status, 'queued');
  const research = enqueue(db, { type: 'research.run' });
  db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", research.id);
  assert.equal(retryRoute(db)(research.id), undefined, 'the route answers through ok()');
  assert.equal(getJob(db, research.id).status, 'queued');
  const post = enqueue(db, { type: 'publish.post', payload: { postId: 'p1' } });
  db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", post.id);
  assert.throws(() => retryJob(db, post.id), /retried from the post/);
});
