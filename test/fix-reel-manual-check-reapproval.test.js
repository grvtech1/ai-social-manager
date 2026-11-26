// A post waiting in the manual check after he has approved the video again (a new version, or a new cover on the same
// one): both ways out still work, and neither sends anything. These tests never contact Instagram or Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { fakePlatforms, secrets, reelPost, failedTry, approveWithNewCover, runPublishJob, postRow, jobsOf, saveRaw } from './reel-publish-world.js';
import { fakeRenderAndQc } from './helpers.js';
import { cancelPost, reconcilePost, recordManualPost, retryPost, schedulePublishing } from '../src/publishing/publisher.js';
import { activeApproval, addVersion, approve, contentDetail, getVersion } from '../src/content/store.js';
import { enqueue, claimNext } from '../src/jobs/queue.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { phoneBlocked } from '../src/web/phone.js';
import { nextStep } from '../src/content/next-step.js';

const FLAGGED = JSON.stringify({ containerId: 'ctr-old', uploaded: true, needsManualCheck: true });
const REEL_URL = 'https://www.instagram.com/reel/ABC123xyz/';
const OLD_HINT = 'Open Instagram and look, or press Retry to upload it again.';
const TOMORROW = () => new Date(Date.now() + 24 * 3600_000);

const itemState = (ctx) => ctx.db.get('SELECT state FROM content_items WHERE id = ?', ctx.item.id).state;
const setItem = (ctx, state) => ctx.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, ctx.item.id);
const publishAgain = (ctx) => schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: ['instagram'] });
const waitingJobs = (ctx) => ctx.db.all("SELECT * FROM jobs WHERE type IN ('publish.post', 'publish.reconcile') AND status IN ('queued', 'paused', 'running')");

/** The same video approved again with another cover: the waiting post keeps the earlier approval. */
async function newCover(name) {
  const ctx = await reelPost(name);
  saveRaw(ctx.db, ctx.postId, FLAGGED);
  ctx.db.run("UPDATE posts SET state = 'needs_reconciliation', recovery_hint = ? WHERE id = ?", OLD_HINT, ctx.postId);
  ctx.db.run("UPDATE jobs SET status = 'failed'");
  await approveWithNewCover(ctx);
  return ctx;
}

/** A try failed, he edited and approved a new version, then pressed "Check platform" on the old post: it waits for him. */
async function newVersion(name, t) {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-old'] = 'PUBLISHED';
  const ctx = await reelPost(name);
  failedTry(ctx.db, ctx.postId, { containerId: 'ctr-old', uploaded: true });
  const old = getVersion(ctx.db, postRow(ctx.db, ctx.postId).version_id);
  const next = addVersion(ctx.db, ctx.item.id, old.package, { createdBy: 'owner' });
  await fakeRenderAndQc(ctx.db, ctx.item.id, next.id);
  await approve(ctx.db, ctx.item.id, { reviewer: 'owner', versionId: next.id, acknowledged: ['disclosure.ai'] });
  await reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
  return { ...ctx, platforms, newVersionId: next.id };
}

const CASES = [
  ['a new cover', async (name, t) => { const platforms = fakePlatforms(t); return { ...(await newCover(name)), platforms }; }],
  ['a new version', newVersion],
];

async function call(ctx, method, url, body) {
  const router = createRouter();
  registerGrowth(router, { db: ctx.db, secrets, getSettings: () => ctx.settings, port: 0 });
  const match = router.match(method, url);
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url, headers: {} });
  return new Promise((resolve, reject) => {
    const res = { writeHead: () => {}, end: (chunk) => resolve(JSON.parse(String(chunk))) };
    Promise.resolve(match.handler(req, res, match.params)).catch(reject);
  });
}

for (const [label, make] of CASES) {
  const key = label.replace(/ /g, '-');

  test(`after ${label}: the set-up is the dead end (the post waits, its approval is gone)`, async (t) => {
    const ctx = await make(`re-setup-${key}`, t);
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'needs_reconciliation');
    assert.notEqual(post.approval_id, activeApproval(ctx.db, ctx.item.id).id);
    assert.equal(itemState(ctx), 'approved');
  });

  test(`after ${label}: the pages learn that Retry cannot work, with words that name both ways out`, async (t) => {
    const ctx = await make(`re-words-${key}`, t);
    const listed = (await call(ctx, 'GET', '/api/posts')).data.find((p) => p.id === ctx.postId);
    for (const post of [contentDetail(ctx.db, ctx.item.id).posts.find((p) => p.id === ctx.postId), listed]) {
      assert.deepEqual([post.needsManualCheck, post.approvalGone], [true, true]);
      assert.match(post.recovery_hint, /earlier approval/);
      assert.match(post.recovery_hint, /"I posted it myself" \(old page: "Record manual post"\)/);
      assert.match(post.recovery_hint, /"Not on my account"/);
      assert.match(post.recovery_hint, /"Publish or schedule…"/);
      assert.doesNotMatch(post.recovery_hint, /Retry/);
    }
  });

  test(`after ${label}: Retry and Publish are refused, and both say which button to press`, async (t) => {
    const ctx = await make(`re-refused-${key}`, t);
    assert.throws(() => retryPost(ctx.db, ctx.postId), (err) => /revoked or replaced/.test(err.message) && /"Not on my account"/.test(err.hint));
    assert.throws(() => publishAgain(ctx), (err) => /Instagram.*waits for your check/.test(err.message) && !/null/.test(err.message)
      && /"I posted it myself"/.test(err.hint) && /"Not on my account"/.test(err.hint));
    assert.equal(postRow(ctx.db, ctx.postId).state, 'needs_reconciliation');
  });

  test(`after ${label}: "not on my account" closes the post, sends nothing and queues nothing`, async (t) => {
    const ctx = await make(`re-close-${key}`, t);
    const before = ctx.platforms.sent();

    const closed = cancelPost(ctx.db, ctx.postId, { notOnAccount: true });

    assert.deepEqual([closed.state, closed.upload_session_json, closed.recovery_hint], ['cancelled', null, null]);
    assert.match(closed.last_error, /not on Instagram.*Nothing was uploaded/);
    assert.deepEqual(waitingJobs(ctx), []);
    assert.deepEqual(ctx.platforms.sent(), before);
    assert.equal(itemState(ctx), 'approved');
  });

  test(`after ${label}: once closed, his Publish press uploads the approved video exactly once`, async (t) => {
    const ctx = await make(`re-publish-${key}`, t);
    cancelPost(ctx.db, ctx.postId, { notOnAccount: true });

    const [postId] = publishAgain(ctx);
    const outcome = await runPublishJob({ ...ctx, postId });

    assert.equal(outcome.result?.state, 'published', outcome.error?.message);
    assert.deepEqual(ctx.platforms.sent(), ['ig.create', 'ig.upload', 'ig.publish']);
    const post = postRow(ctx.db, postId);
    assert.equal(post.approval_id, activeApproval(ctx.db, ctx.item.id).id);
    assert.equal(post.version_id, ctx.newVersionId ?? postRow(ctx.db, ctx.postId).version_id);
    assert.equal(waitingJobs(ctx).filter((j) => j.type === 'publish.post').length, 0);
  });
}

test('"it is on my account" after a new version: the old post is recorded, the new version is not marked published', async (t) => {
  const ctx = await newVersion('re-link-version', t);

  const settled = recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings);

  assert.deepEqual([settled.id, settled.state, settled.mode], [ctx.postId, 'published', 'manual']);
  assert.notEqual(settled.version_id, ctx.newVersionId);
  assert.equal(itemState(ctx), 'approved');
  assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM posts WHERE content_id = ?', ctx.item.id).n, 1);
  assert.deepEqual(ctx.platforms.sent(), []);
  assert.deepEqual(waitingJobs(ctx), []);
  assert.throws(() => publishAgain(ctx), /Already posted on instagram/, 'it is on the account: no second post');
});

test('"it is on my account" after a new cover on the same video: the post and the video are published', async (t) => {
  fakePlatforms(t);
  const ctx = await newCover('re-link-cover');

  const settled = recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings);

  assert.deepEqual([settled.id, settled.state, itemState(ctx)], [ctx.postId, 'published', 'published']);
});

test('the link goes to the waiting post even when another version is already recorded on that platform', async (t) => {
  const ctx = await newVersion('re-link-two', t);
  const at = new Date().toISOString();
  ctx.db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_url, created_at, updated_at)
    VALUES ('post_other', ?, 'instagram', '0-other-version', 'apr_other', 'published', 'manual', 'https://www.instagram.com/reel/OTHER1/', ?, ?)`, ctx.item.id, at, at);

  const settled = recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: REEL_URL }, ctx.settings);

  assert.deepEqual([settled.id, settled.state], [ctx.postId, 'published']);
  assert.match(postRow(ctx.db, 'post_other').remote_url, /OTHER1/, 'the other record is not touched');
});

test('closing needs his explicit word', async (t) => {
  fakePlatforms(t);
  const ctx = await newCover('re-close-word');
  for (const options of [undefined, {}, { notOnAccount: false }, { notOnAccount: 'true' }]) {
    assert.throws(() => cancelPost(ctx.db, ctx.postId, options), /cannot be cancelled here/);
  }
  assert.equal(postRow(ctx.db, ctx.postId).upload_session_json, FLAGGED);
});

for (const [state, session] of [['scheduled', null], ['published', null], ['failed', null], ['needs_reconciliation', '{"containerId":"ctr-old"}']]) {
  test(`"not on my account" is refused for a ${state} post that does not wait for him`, async () => {
    const ctx = await reelPost(`re-close-not-${state}`);
    ctx.db.run('UPDATE posts SET state = ?, upload_session_json = ? WHERE id = ?', state, session, ctx.postId);
    assert.throws(() => cancelPost(ctx.db, ctx.postId, { notOnAccount: true }), /does not wait for your check/);
    assert.deepEqual([postRow(ctx.db, ctx.postId).state, postRow(ctx.db, ctx.postId).upload_session_json], [state, session]);
  });
}

test('closing is held back while a job checks the post', async (t) => {
  fakePlatforms(t);
  const ctx = await newCover('re-close-running');
  enqueue(ctx.db, { type: 'publish.reconcile', payload: { postId: ctx.postId }, priority: 100 });
  claimNext(ctx.db, 'test-worker', 60_000, new Date(Date.now() + 1000));
  assert.throws(() => cancelPost(ctx.db, ctx.postId, { notOnAccount: true }), /checking this post right now/);
  assert.equal(postRow(ctx.db, ctx.postId).state, 'needs_reconciliation');
});

test('closing stops a check and an upload that only wait for their turn', async (t) => {
  fakePlatforms(t);
  const ctx = await newCover('re-close-queued');
  for (const type of ['publish.reconcile', 'publish.post']) enqueue(ctx.db, { type, payload: { postId: ctx.postId }, runAfter: TOMORROW().toISOString() });
  cancelPost(ctx.db, ctx.postId, { notOnAccount: true });
  assert.deepEqual(waitingJobs(ctx), []);
});

/** A post waiting in the manual check with its approval still current; the video in `state`. */
async function waitingIn(name, state) {
  const ctx = await reelPost(name);
  saveRaw(ctx.db, ctx.postId, FLAGGED);
  ctx.db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", ctx.postId);
  ctx.db.run("UPDATE jobs SET status = 'failed'");
  setItem(ctx, state);
  return ctx;
}

function otherPost(ctx, state) {
  const own = postRow(ctx.db, ctx.postId);
  ctx.db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', ?, ?, ?, 'publish', ?, ?)`,
    `post_yt_${state}_${ctx.postId}`, ctx.item.id, own.version_id, own.approval_id, state, own.created_at, own.updated_at);
}

for (const [from, other, to] of [
  ['uploading', null, 'approved'], ['scheduled', null, 'approved'], ['failed', null, 'approved'], ['approved', null, 'approved'],
  ['uploading', 'published', 'published'], ['published', 'published', 'published'],
  ['scheduled', 'scheduled', 'scheduled'], ['scheduled', 'scheduled_remote', 'scheduled'], ['uploading', 'uploading', 'uploading'],
]) {
  test(`closing on a ${from} video${other ? ` with a ${other} YouTube post` : ''} leaves it ${to}`, async () => {
    const ctx = await waitingIn(`re-state-${from}-${other}`, from);
    if (other) otherPost(ctx, other);
    cancelPost(ctx.db, ctx.postId, { notOnAccount: true });
    assert.equal(itemState(ctx), to);
  });
}

test('closing never marks a video approved when it has no approval', async () => {
  const ctx = await waitingIn('re-state-review', 'review_required');
  ctx.db.run('UPDATE approvals SET revoked_at = ?', new Date().toISOString());
  cancelPost(ctx.db, ctx.postId, { notOnAccount: true });
  assert.equal(itemState(ctx), 'review_required');
});

test('with the approval still current, Retry stays the way out and the saved words stay', async () => {
  const ctx = await waitingIn('re-current', 'uploading');
  ctx.db.run('UPDATE posts SET recovery_hint = ? WHERE id = ?', OLD_HINT, ctx.postId);
  const post = contentDetail(ctx.db, ctx.item.id).posts[0];
  assert.deepEqual([post.approvalGone, post.recovery_hint], [false, OLD_HINT]);
  assert.throws(() => publishAgain(ctx), (err) => /waits for your check/.test(err.message) && /Retry/.test(err.hint) && /"I posted it myself"/.test(err.hint));
});

test('the route closes the post only with the confirmed body, also from the phone', async (t) => {
  fakePlatforms(t);
  const ctx = await newCover('re-route');
  const url = `/api/posts/${ctx.postId}/cancel`;
  assert.equal(phoneBlocked('POST', url), false);
  await assert.rejects(call(ctx, 'POST', url), /cannot be cancelled here/);
  await assert.rejects(call(ctx, 'POST', url, null), /cannot be cancelled here/);

  const answer = await call(ctx, 'POST', url, { notOnAccount: true });

  assert.equal(answer.data.state, 'cancelled');
  assert.equal(jobsOf(ctx.db, 'publish.post', ctx.postId).some((j) => j.status === 'queued'), false);
});

test('the next step names the manual check of an earlier version too', async (t) => {
  const ctx = await newVersion('re-next', t);
  const detail = contentDetail(ctx.db, ctx.item.id);
  const next = nextStep({ item: detail.item, posts: detail.posts, mode: 'publish_approved' });
  assert.deepEqual([next.who, next.action], ['you', 'posts']);
  assert.match(next.text, /^Instagram: .*"Not on my account"/);
});

test('an earlier version\'s post that does not wait for him is still left out of the next step', async (t) => {
  const ctx = await newVersion('re-next-old', t);
  ctx.db.run("UPDATE posts SET state = 'failed', upload_session_json = NULL WHERE id = ?", ctx.postId);
  const detail = contentDetail(ctx.db, ctx.item.id);
  assert.doesNotMatch(nextStep({ item: detail.item, posts: detail.posts, mode: 'publish_approved' }).text, /Instagram has an issue/);
});
