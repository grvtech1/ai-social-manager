// Retry, Cancel and "Not on my account" (28 Nov review LOWs):
// - Retry keeps a planned time that is still ahead (it used to set "now", so a post planned for tomorrow went out at once,
//   and a held YouTube early upload went public at once instead of at its time);
// - each press leaves an audit row (who: owner or phone), and the close is one transaction (all of it, or nothing).
// These tests never contact a platform.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { reelPost, failedTry, postRow, jobsOf, saveRaw, secrets } from './reel-publish-world.js';
import { cancelPost, retryPost } from '../src/publishing/publisher.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';

const TOMORROW = () => new Date(Date.now() + 24 * 3600_000).toISOString();
const YESTERDAY = () => new Date(Date.now() - 24 * 3600_000).toISOString();
const FLAGGED = JSON.stringify({ containerId: 'ctr-old', uploaded: true, needsManualCheck: true });

const auditRows = (db, action) => db.all('SELECT actor, action, target, details_json FROM audit_log WHERE action = ? ORDER BY id', action);
const itemState = (ctx) => ctx.db.get('SELECT state FROM content_items WHERE id = ?', ctx.item.id).state;
const openJobs = (ctx) => jobsOf(ctx.db, 'publish.post', ctx.postId).filter((j) => ['queued', 'paused', 'running'].includes(j.status));

/** A failed post (its job used up) whose planned time is `at`. */
async function failedPost(name, { platform = 'instagram', at } = {}) {
  const ctx = await reelPost(name, platform);
  failedTry(ctx.db, ctx.postId, { uploaded: false });
  ctx.db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', at, ctx.postId);
  return ctx;
}

/** A post waiting for his check (Instagram said published, the Reel was not found). */
async function waitingPost(name) {
  const ctx = await reelPost(name);
  saveRaw(ctx.db, ctx.postId, FLAGGED);
  ctx.db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", ctx.postId);
  ctx.db.run("UPDATE jobs SET status = 'failed'");
  return ctx;
}

async function call(ctx, method, url, body, { viaPhone = false } = {}) {
  const router = createRouter();
  registerGrowth(router, { db: ctx.db, secrets, getSettings: () => ctx.settings, port: 0 });
  const match = router.match(method, url);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url, headers: {}, viaPhone });
  return new Promise((resolve, reject) => {
    const res = { writeHead: () => {}, end: (chunk) => resolve(JSON.parse(String(chunk))) };
    Promise.resolve(match.handler(req, res, match.params)).catch(reject);
  });
}

// ── Retry keeps a planned time that is still ahead ───────────────────────────────────────────────────────────────────

test('Retry of a failed post planned for tomorrow keeps tomorrow: the job waits for it and the video reads scheduled', async () => {
  const at = TOMORROW();
  const ctx = await failedPost('retry-ahead', { at });
  try {
    retryPost(ctx.db, ctx.postId, { settings: ctx.settings });
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'scheduled');
    assert.equal(post.scheduled_at, at, 'the planned time stays');
    assert.match(post.recovery_hint ?? '', /planned time/);
    const [job] = openJobs(ctx);
    assert.ok(job, 'one publish job is queued');
    assert.equal(job.run_after, at, 'the job runs at the planned time, not now');
    assert.equal(itemState(ctx), 'scheduled');
  } finally { ctx.db.close(); }
});

test('Retry of a failed post whose time has passed still goes now (unchanged)', async () => {
  const ctx = await failedPost('retry-past', { at: YESTERDAY() });
  try {
    const before = Date.now();
    retryPost(ctx.db, ctx.postId, { settings: ctx.settings });
    const post = postRow(ctx.db, ctx.postId);
    assert.ok(new Date(post.scheduled_at).getTime() >= before - 1000, 'scheduled for now');
    assert.equal(post.recovery_hint, null);
    const [job] = openJobs(ctx);
    assert.ok(new Date(job.run_after).getTime() <= Date.now(), 'the job can run at once');
  } finally { ctx.db.close(); }
});

test('Retry of a YouTube early upload planned for tomorrow uploads now but keeps the publish time (never public at once)', async () => {
  const at = TOMORROW();
  const ctx = await failedPost('retry-yt-early', { platform: 'youtube', at });
  const settings = { ...ctx.settings, publishing: { ...ctx.settings.publishing, youtube: { ...ctx.settings.publishing.youtube, uploadEarlyWithPublishAt: true } } };
  try {
    retryPost(ctx.db, ctx.postId, { settings });
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.scheduled_at, at, 'the publish time stays, so the upload carries publishAt');
    const [job] = openJobs(ctx);
    assert.ok(new Date(job.run_after).getTime() <= Date.now(), 'the early upload runs now');
  } finally { ctx.db.close(); }
});

test('Retry without settings (an older caller) never sends early: the job waits for the planned time', async () => {
  const at = TOMORROW();
  const ctx = await failedPost('retry-no-settings', { platform: 'youtube', at });
  try {
    retryPost(ctx.db, ctx.postId);
    assert.equal(openJobs(ctx)[0].run_after, at);
  } finally { ctx.db.close(); }
});

// ── Audit rows ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('Retry, Cancel and "Not on my account" each leave an audit row naming the post, its video and platform', async () => {
  const a = await failedPost('audit-retry', { at: YESTERDAY() });
  const b = await reelPost('audit-cancel');
  const c = await waitingPost('audit-close');
  try {
    retryPost(a.db, a.postId, { settings: a.settings });
    cancelPost(b.db, b.postId);
    cancelPost(c.db, c.postId, { notOnAccount: true });
    for (const [ctx, action] of [[a, 'post.retry'], [b, 'post.cancel'], [c, 'post.close_not_on_account']]) {
      const rows = auditRows(ctx.db, action);
      assert.equal(rows.length, 1, `${action}: one row`);
      assert.equal(rows[0].actor, 'owner');
      assert.equal(rows[0].target, ctx.postId);
      assert.deepEqual(JSON.parse(rows[0].details_json), { contentId: ctx.item.id, platform: 'instagram' });
    }
  } finally { a.db.close(); b.db.close(); c.db.close(); }
});

test('a press from the paired phone is written as "phone"; from the laptop as "owner"', async () => {
  const phone = await waitingPost('audit-phone');
  const laptop = await failedPost('audit-laptop', { at: YESTERDAY() });
  try {
    const closed = await call(phone, 'POST', `/api/posts/${phone.postId}/cancel`, { notOnAccount: true }, { viaPhone: true });
    assert.equal(closed.data.state, 'cancelled');
    assert.equal(auditRows(phone.db, 'post.close_not_on_account')[0].actor, 'phone');
    await call(laptop, 'POST', `/api/posts/${laptop.postId}/retry`, undefined);
    assert.equal(auditRows(laptop.db, 'post.retry')[0].actor, 'owner');
  } finally { phone.db.close(); laptop.db.close(); }
});

// ── One transaction ──────────────────────────────────────────────────────────────────────────────────────────────────

test('"Not on my account" is all or nothing: a failure part-way leaves the post waiting, its upload and video untouched', async () => {
  const ctx = await waitingPost('close-atomic');
  const stateBefore = itemState(ctx);
  ctx.db.audit = () => { throw new Error('disk full'); };
  try {
    assert.throws(() => cancelPost(ctx.db, ctx.postId, { notOnAccount: true }), /disk full/);
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'needs_reconciliation', 'still waiting for his check');
    assert.equal(post.upload_session_json, FLAGGED, 'the saved upload is kept');
    assert.equal(itemState(ctx), stateBefore);
  } finally { ctx.db.close(); }
});

test('Retry is all or nothing: a failure part-way queues no job and leaves the post failed', async () => {
  const ctx = await failedPost('retry-atomic', { at: TOMORROW() });
  ctx.db.audit = () => { throw new Error('disk full'); };
  try {
    assert.throws(() => retryPost(ctx.db, ctx.postId, { settings: ctx.settings }), /disk full/);
    assert.equal(postRow(ctx.db, ctx.postId).state, 'failed');
    assert.equal(openJobs(ctx).length, 0);
  } finally { ctx.db.close(); }
});
