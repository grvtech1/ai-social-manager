// Numbers that are not lost (20 Oct: two videos' 24-hour numbers were lost when the laptop's internet was down at that
// minute — three tries in a minute and a half, then never again — and Home showed "—"; nothing showed before 24 h).
// A first look at 2 h; each reading keeps trying for hours; a reading still missing is asked for again while it can
// count; a secret-store hiccup is tried again; Home says which numbers are missing. No network.
import test from 'node:test';
import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { AppError, IntegrationError } from '../src/core/errors.js';
import { backoffMs, claimNext, enqueue, fail } from '../src/jobs/queue.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { createScheduler } from '../src/jobs/scheduler.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { catchUpSnapshots, numbersMissing, retryableRead, scheduleSnapshots, SNAPSHOT_MAX_ATTEMPTS, snapshotAges } from '../src/analytics/snapshots.js';

const NOW = new Date('2026-10-19T19:00:00Z');
const HOUR = 3_600_000;
const before = (h, now = NOW) => new Date(now.getTime() - h * HOUR).toISOString();
const quiet = { info() {}, warn() {}, error() {} };

/** A published post, `ageH` hours old at `now`. */
function post(db, ageH, { platform = 'youtube', now = NOW } = {}) {
  const id = newId('post');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at)
    VALUES (?, 'cnt_x', ?, ?, 'apr_x', 'published', 'publish', ?, ?, ?, ?)`, id, platform, `ver_${id}`, `r${id}`, before(ageH, now), before(ageH, now), before(ageH, now));
  return id;
}
const reading = (db, postId, ageH) => db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'youtube', 'views', 67, ?, ?, 'test', 'api')", postId, NOW.toISOString(), ageH);
const lateJobs = (db) => db.all("SELECT json_extract(payload_json, '$.postId') AS postId, json_extract(payload_json, '$.ageHours') AS h FROM jobs WHERE type = 'analytics.collect' AND idempotency_key LIKE '%:late:%' ORDER BY id");

test('a post is first read at 2 h, then at the ages Settings lists; each reading keeps trying for about three hours', () => {
  const db = freshDb('snap-schedule');
  try {
    const settings = settingsFor(db, {});
    assert.deepEqual(snapshotAges(settings), [2, 24, 72, 168]);
    assert.deepEqual(snapshotAges({ analytics: { snapshotAgesHours: [24, 2] } }), [2, 24], 'listed once, in order');
    const id = post(db, 0);
    scheduleSnapshots(db, settings, id, NOW.toISOString());
    const jobs = db.all("SELECT id, payload_json, max_attempts, run_after FROM jobs WHERE type = 'analytics.collect' ORDER BY run_after");
    assert.deepEqual(jobs.map((j) => JSON.parse(j.payload_json).ageHours), [2, 24, 72, 168]);
    assert.equal(jobs[0].run_after, new Date(NOW.getTime() + 2 * HOUR).toISOString());
    assert.ok(jobs.every((j) => j.max_attempts === SNAPSHOT_MAX_ATTEMPTS));
    // Was: 3 tries within 1.5 minutes. Now the waits between tries add up to about three hours.
    const waits = Array.from({ length: SNAPSHOT_MAX_ATTEMPTS - 1 }, (_, i) => backoffMs(i + 1, () => 0.5));
    assert.ok(waits.reduce((a, b) => a + b, 0) / HOUR > 2.5);
    // The queue really keeps the reading: a network error re-queues it until the last try.
    db.run("DELETE FROM jobs WHERE type = 'analytics.collect' AND id != ?", jobs[0].id);
    const later = new Date('2030-01-01T00:00:00Z');
    for (let i = 1; i <= SNAPSHOT_MAX_ATTEMPTS; i += 1) {
      const job = claimNext(db, 'w1', 60_000, later);
      assert.equal(job?.id, jobs[0].id, `try ${i}`);
      fail(db, job.id, new IntegrationError('Network error calling graph.instagram.com: ENOTFOUND', { retryable: true }), { retryable: true });
      assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, i < SNAPSHOT_MAX_ATTEMPTS ? 'queued' : 'failed');
    }
  } finally {
    db.close();
  }
});

test('a reading still missing is asked for again while it can count — never when it is there, waiting, or too late', () => {
  const db = freshDb('snap-catchup');
  try {
    const settings = settingsFor(db, {});
    const lost = post(db, 28); // its 24 h reading failed; a reading up to 32.4 h still counts
    const read = post(db, 26);
    reading(db, read, 24.5);
    post(db, 40); // the 24 h window closed at 32.4 h; 72 h is not due
    const waiting = post(db, 27); // its 24 h job is queued again (backing off)
    enqueue(db, { type: 'analytics.collect', payload: { postId: waiting, label: '24h', ageHours: 24 }, runAfter: new Date(NOW.getTime() + 30 * 60_000).toISOString() });
    const laterOnly = post(db, 29); // only its 72 h job waits: that is not the 24 h reading
    enqueue(db, { type: 'analytics.collect', payload: { postId: laterOnly, label: '72h', ageHours: 72 }, runAfter: new Date(NOW.getTime() + 43 * HOUR).toISOString() });
    const early = post(db, 2.5); // the first look failed; it counts until 2.7 h
    const old = post(db, 73); // its 72 h reading never came
    // A reading of another age already due (overdue: it runs next) gives this one too, at the post's age now.
    const overdue = post(db, 30);
    enqueue(db, { type: 'analytics.collect', payload: { postId: overdue, label: '2h', ageHours: 2 }, runAfter: before(27.9) });
    const asked = catchUpSnapshots(db, settings, NOW).map((x) => `${x.postId}@${x.ageHours}`).sort();
    assert.deepEqual(asked, [`${lost}@24`, `${laterOnly}@24`, `${early}@2`, `${old}@72`].sort());
    assert.ok(db.all("SELECT max_attempts FROM jobs WHERE idempotency_key LIKE '%:late:%'").every((j) => j.max_attempts === SNAPSHOT_MAX_ATTEMPTS));
    // Ten minutes on: they are waiting, nothing new.
    assert.deepEqual(catchUpSnapshots(db, settings, new Date(NOW.getTime() + 10 * 60_000)), []);
    // They failed again: nothing more within the same six hours; after them, once more if it can still count.
    db.run("UPDATE jobs SET status = 'failed' WHERE idempotency_key LIKE '%:late:%'");
    assert.deepEqual(catchUpSnapshots(db, settings, new Date(NOW.getTime() + HOUR)), []);
    assert.deepEqual(catchUpSnapshots(db, settings, new Date(NOW.getTime() + 5 * HOUR)).map((x) => `${x.postId}@${x.ageHours}`), [`${old}@72`], 'only the 72 h reading can still count');
    assert.equal(lateJobs(db).length, 5);
  } finally {
    db.close();
  }
});

test('the scheduler asks for missed readings on its first tick, then at most every ten minutes', () => {
  const db = freshDb('snap-scheduler');
  try {
    const settings = settingsFor(db, {});
    const now = new Date();
    const lost = post(db, 26, { now });
    const scheduler = createScheduler({ db, getSettings: () => settings, log: quiet });
    scheduler.tick();
    assert.deepEqual(lateJobs(db).map((j) => [j.postId, j.h]), [[lost, 24]]);
    db.run("UPDATE jobs SET status = 'failed' WHERE idempotency_key LIKE '%:late:%'");
    db.run('DELETE FROM jobs WHERE idempotency_key LIKE ?', '%:late:%');
    scheduler.tick(); // the next tick, seconds later: not asked again yet
    assert.equal(lateJobs(db).length, 0);
  } finally {
    db.close();
  }
});

test('a secret-store hiccup while reading numbers is tried again; other errors stay as they are', async () => {
  const dpapi = new AppError('secret_store_failed', 'The Windows secret store (DPAPI) could not process the value');
  const again = retryableRead(dpapi);
  assert.deepEqual([again.code, again.message, again.retryable], ['secret_store_failed', dpapi.message, true]);
  assert.equal(dpapi.retryable, false, 'the original error is not changed');
  const missing = new AppError('not_found', 'Post not found', { status: 404 });
  assert.equal(retryableRead(missing), missing);
  // Through the job: the YouTube key cannot be read, so the job is to be tried again.
  const db = freshDb('snap-handler');
  try {
    const settings = settingsFor(db, {});
    const id = post(db, 24, { now: new Date() });
    const secrets = { has: () => true, get: async () => { throw dpapi; } };
    const handlers = createHandlers({ db, secrets, getSettings: () => settings });
    await assert.rejects(handlers['analytics.collect']({ postId: id, label: '24h' }, { log: () => {}, job: { id: 'job_x' } }), (err) => err.retryable === true && err.code === 'secret_store_failed');
  } finally {
    db.close();
  }
});

test('numbers asked for by hand: one reading at a time per post (Home\'s ⟳ and Publishing\'s button)', async () => {
  const db = freshDb('snap-manual');
  try {
    const settings = settingsFor(db, {});
    const routes = {};
    const router = Object.fromEntries(['get', 'post', 'put', 'del'].map((m) => [m, (p, h) => { routes[`${m} ${p}`] = h; }]));
    registerGrowth(router, { db, secrets: { has: () => false }, getSettings: () => settings, port: 0 });
    const press = async () => {
      let body = '';
      await routes['post /api/posts/:id/collect'](Readable.from([]), { writeHead() {}, end(b) { body = b; } }, { id: 'post_x' });
      return JSON.parse(body).data;
    };
    const first = await press();
    assert.equal((await press()).id, first.id, 'pressed again while it waits: the same job');
    db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", first.id);
    assert.notEqual((await press()).id, first.id, 'after it ran: a new reading');
  } finally {
    db.close();
  }
});

test('Home knows which numbers are missing: none yet past the first look and an hour more', () => {
  const none = { views: null, likes: null };
  assert.equal(numbersMissing(before(4), none, NOW), true);
  assert.equal(numbersMissing(before(2.5), none, NOW), false, 'the first look is not due yet');
  assert.equal(numbersMissing(before(30), { views: 0, likes: null }, NOW), false, 'zero is a number');
  assert.equal(numbersMissing(before(30), { views: null, likes: 2 }, NOW), false);
  assert.equal(numbersMissing(null, none, NOW), false);
});
