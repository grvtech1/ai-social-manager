// W0.4 F2 and F6: a missed slot says why (asleep, waiting behind another job, a revoked approval), and a post whose approval was
// revoked by a sibling platform says why (and where). Before, every miss said "computer asleep, off or offline", also for a
// 44 min job that blocked the queue, and Instagram and Facebook said only "approval revoked or replaced".
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { missReason } from '../src/publishing/miss-reason.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { enqueue } from '../src/jobs/queue.js';
import { plainError } from '../public/js/plain-errors.js';

const MIN = 60_000;
const at = (ms) => new Date(ms).toISOString();

async function scheduled(db, settings, platforms = ['youtube']) {
  for (const p of platforms) saveAccount(db, p, { status: 'connected' });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const ids = schedulePublishing(db, settings, item.id, { platforms });
  return { item, ids };
}

/** A publish job row as the worker would hand it over: due at `dueMs`, started at `startedMs`. */
function publishJob(db, postId, dueMs, startedMs) {
  const job = enqueue(db, { type: 'publish.post', payload: { postId }, priority: 10, idempotencyKey: `t:${postId}` });
  db.run("UPDATE jobs SET run_after = ?, started_at = ?, status = 'running' WHERE id = ?", at(dueMs), at(startedMs), job.id);
  return { id: job.id, payload: { postId }, run_after: at(dueMs), started_at: at(startedMs), attempts: 1, max_attempts: 4 };
}

function otherJob(db, type, startedMs, finishedMs, status = 'succeeded') {
  const job = enqueue(db, { type, idempotencyKey: `other:${type}:${startedMs}` });
  db.run('UPDATE jobs SET status = ?, started_at = ?, finished_at = ? WHERE id = ?', status, at(startedMs), status === 'running' ? null : at(finishedMs), job.id);
  return job.id;
}

async function missedSetup({ lateMin = 40, platforms = ['youtube'] } = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  const { item, ids } = await scheduled(db, settings, platforms);
  const now = Date.now();
  const slot = now - lateMin * MIN;
  for (const id of ids) db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', at(slot), id);
  return { db, settings, item, ids, now, slot };
}

const lastAttempt = (db, postId) => db.get('SELECT * FROM publish_attempts WHERE post_id = ? ORDER BY id DESC LIMIT 1', postId);

test('miss text names sleep when a sleep_gap covers the slot', async () => {
  const { db, settings, ids, now, slot } = await missedSetup();
  db.audit('scheduler', 'sleep_gap', null, { from: at(slot - 30 * MIN), to: at(now - MIN), minutes: 70 });
  const job = publishJob(db, ids[0], slot, now);
  const r = await publishPost({ db, secrets: null, settings, postId: ids[0], job, adapters: {} });
  assert.equal(r.missed, true);
  const post = db.get('SELECT last_error FROM posts WHERE id = ?', ids[0]);
  assert.match(post.last_error, /asleep/);
  assert.equal(JSON.parse(lastAttempt(db, ids[0]).details_json).missReason, 'asleep');
});

test('miss text says the app was busy sending another video when another publish held the lane', async () => {
  const { db, settings, ids, now, slot } = await missedSetup();
  otherJob(db, 'publish.post', slot - 12 * MIN, now);
  const job = publishJob(db, ids[0], slot, now);
  await publishPost({ db, secrets: null, settings, postId: ids[0], job, adapters: {} });
  const { last_error: text } = db.get('SELECT last_error FROM posts WHERE id = ?', ids[0]);
  assert.match(text, /busy sending another video/);
  assert.match(text, /waited \d+ min/);
  assert.doesNotMatch(text, /asleep/);
  assert.equal(JSON.parse(lastAttempt(db, ids[0]).details_json).missReason, 'lane_busy');
});

test('a still-running publish job that began before the slot is named too; a long non-publish job is no longer a cause', async () => {
  const a = await missedSetup();
  otherJob(a.db, 'publish.post', a.slot - 5 * MIN, a.now, 'running');
  const postA = a.db.get('SELECT * FROM posts WHERE id = ?', a.ids[0]);
  assert.equal(missReason(a.db, { job: publishJob(a.db, a.ids[0], a.slot, a.now), post: postA, at: a.now }).code, 'lane_busy');
  // The main worker's jobs cannot hold a publish any more (F1): a script job over the slot is not the reason.
  const b = await missedSetup();
  otherJob(b.db, 'content.script', b.slot - 12 * MIN, b.now);
  const postB = b.db.get('SELECT * FROM posts WHERE id = ?', b.ids[0]);
  assert.equal(missReason(b.db, { job: publishJob(b.db, b.ids[0], b.slot, b.now), post: postB, at: b.now }).code, 'other');
});

test('a short main-worker job overlapping the slot while another publish held the lane: the reason is the lane', async () => {
  const { db, ids, now, slot } = await missedSetup();
  otherJob(db, 'publish.post', slot - 5 * MIN, now);
  otherJob(db, 'content.script', slot - 2 * MIN, slot + 3 * MIN);
  const post = db.get('SELECT * FROM posts WHERE id = ?', ids[0]);
  const r = missReason(db, { job: publishJob(db, ids[0], slot, now), post, at: now });
  assert.equal(r.code, 'lane_busy');
  assert.doesNotMatch(r.text, /content\.script/);
});

test('a sleep wins over a job that was also running (the sleep is why the slot passed)', async () => {
  const { db, ids, now, slot } = await missedSetup();
  db.audit('scheduler', 'sleep_gap', null, { from: at(slot - MIN), to: at(now), minutes: 99 });
  otherJob(db, 'publish.post', slot - 12 * MIN, now);
  const job = publishJob(db, ids[0], slot, now);
  const post = db.get('SELECT * FROM posts WHERE id = ?', ids[0]);
  assert.equal(missReason(db, { job, post, at: now }).code, 'asleep');
});

test('a revoked approval is the reason when nothing else explains the miss', async () => {
  const { db, ids, now, slot } = await missedSetup();
  const post = db.get('SELECT * FROM posts WHERE id = ?', ids[0]);
  db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'sources changed before publishing' WHERE id = ?", at(slot + MIN), post.approval_id);
  const job = publishJob(db, ids[0], slot, now);
  const r = missReason(db, { job, post, at: now });
  assert.equal(r.code, 'approval_revoked');
  assert.match(r.text, /sources changed before publishing/);
});

test('with no cause on record the old words stay (the app was off or offline)', async () => {
  const { db, ids, now, slot } = await missedSetup();
  const post = db.get('SELECT * FROM posts WHERE id = ?', ids[0]);
  const r = missReason(db, { job: publishJob(db, ids[0], slot, now), post, at: now });
  assert.equal(r.code, 'other');
  assert.equal(r.text, '(computer asleep, off or offline)');
});

test('a job that waited only a few seconds is not blamed', async () => {
  const { db, ids, now, slot } = await missedSetup();
  otherJob(db, 'publish.post', slot - 5 * MIN, slot + 5_000);
  const post = db.get('SELECT * FROM posts WHERE id = ?', ids[0]);
  const r = missReason(db, { job: publishJob(db, ids[0], slot, slot + 5_000), post, at: slot + 5_000 });
  assert.notEqual(r.code, 'lane_busy');
  assert.ok(now > slot);
});

test('miss text keeps the retry cause', async () => {
  const { db, settings, ids, now, slot } = await missedSetup();
  db.run("UPDATE posts SET last_error = 'Instagram could not process the video: ERROR (retrying)' WHERE id = ?", ids[0]);
  const job = { ...publishJob(db, ids[0], slot, now), payload: { postId: ids[0], retryOfJobId: 'job_x' } };
  await publishPost({ db, secrets: null, settings, postId: ids[0], job, adapters: {} });
  const { last_error: text } = db.get('SELECT last_error FROM posts WHERE id = ?', ids[0]);
  assert.match(text, /while trying again after: Instagram could not process the video: ERROR/);
  assert.equal(JSON.parse(lastAttempt(db, ids[0]).details_json).missReason, 'retry');
});

test('the screen explains each kind of miss in plain words', () => {
  const asleep = 'Missed its slot by 40 min (computer asleep or off). Policy "hold_for_review": not published automatically.';
  const busy = 'Missed its slot by 32 min (the app was busy sending another video: waited 32 min). Policy "hold_for_review": not published automatically.';
  const old = 'Missed its slot by 42 min (computer asleep, off or offline). Policy "skip": not published automatically.';
  assert.match(plainError(asleep).what, /off or asleep/);
  assert.match(plainError(busy).what, /busy sending another video/);
  const older = 'Missed its slot by 32 min (the app waited 32 min behind another job: content.script). Policy "hold_for_review": not published automatically.';
  assert.match(plainError(older).what, /busy with another job/, 'rows written before the lane keep their words');
  assert.match(plainError(old).what, /off, asleep or offline/);
});

// ---- F6 ----

test('approval_invalid text includes the revoke reason and the platform that held it', async () => {
  const { db, settings, ids, now } = await missedSetup({ lateMin: 0, platforms: ['youtube', 'instagram'] });
  const [yt, ig] = ids;
  const posts = ids.map((id) => db.get('SELECT * FROM posts WHERE id = ?', id));
  assert.equal(posts[0].platform, 'youtube');
  // YouTube's check revoked the approval that all of the video's posts share, and held its own post.
  db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'sources changed before publishing' WHERE id = ?", at(now), posts[0].approval_id);
  db.run("UPDATE posts SET state = 'held_for_review' WHERE id = ?", yt);
  await assert.rejects(
    publishPost({ db, secrets: null, settings, postId: ig, job: publishJob(db, ig, now, now), adapters: {} }),
    (err) => err.code === 'approval_invalid'
      && /revoked or replaced: sources changed before publishing/.test(err.message)
      && /held on YouTube/.test(err.message),
  );
  const stored = db.get('SELECT last_error FROM posts WHERE id = ?', ig).last_error;
  assert.match(stored, /sources changed before publishing/);
});

test('approval_invalid keeps the old words when the approval has no revoke reason', async () => {
  const { db, settings, ids, now } = await missedSetup({ lateMin: 0 });
  const post = db.get('SELECT * FROM posts WHERE id = ?', ids[0]);
  db.run('UPDATE approvals SET revoked_at = ? WHERE id = ?', at(now), post.approval_id);
  await assert.rejects(
    publishPost({ db, secrets: null, settings, postId: ids[0], job: publishJob(db, ids[0], now, now), adapters: {} }),
    (err) => err.message === 'The approval for this post was revoked or replaced',
  );
});

test('the screen shows the revoke reason of a sibling platform', () => {
  const text = 'The approval for this post was revoked or replaced: sources changed before publishing (held on YouTube)';
  const plain = plainError(text);
  assert.equal(plain.code, 'approval_changed');
  assert.match(plain.what, /sources changed before publishing \(held on YouTube\)/);
  assert.match(plainError('The approval for this post was revoked or replaced').what, /cancelled or replaced/);
});
