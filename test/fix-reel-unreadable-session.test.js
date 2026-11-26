// Saved upload progress that is there but cannot be read may name a video already on the platform: nothing is sent, the
// saved text is left as it is, and the post waits for his check (paste the link, or his own Retry).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatforms, secrets, reelPost, approveWithNewCover, postRow, jobsOf, saveRaw } from './reel-publish-world.js';
import {
  applyPostCover, cancelPost, needsManualCheck, postCoverInfo, publishPost, reconcilePost, recordManualPost, reschedule, retryPost,
  schedulePublishing, verifyScheduledPost,
} from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';

const BROKEN = '{"containerId":"ctr-old"'; // a record cut off while it was written
const UNREADABLE = Object.freeze([BROKEN, 'null', '[]', '"text"', '42', 'false', '   ']);
const PLATFORMS = Object.freeze(['instagram', 'facebook', 'youtube']);
const LINKS = Object.freeze({ instagram: 'https://www.instagram.com/reel/ABC123xyz/', facebook: 'https://www.facebook.com/reel/1234567890', youtube: 'https://www.youtube.com/shorts/abcdefghijk' });

const column = (db, postId) => postRow(db, postId).upload_session_json;
const queued = (db, postId) => jobsOf(db, 'publish.post', postId).filter((j) => j.status === 'queued');

/** A post with that saved text, and a stand-in for the publish step that records whether it was reached. */
async function broken(t, platform, raw = BROKEN, name = 'broken') {
  const platforms = fakePlatforms(t);
  const ctx = await reelPost(`${name}-${platform}`, platform);
  saveRaw(ctx.db, ctx.postId, raw);
  const reached = [];
  const stub = async () => { reached.push(platform); return { remoteId: 'second-copy', url: 'https://example.invalid/', state: 'published' }; };
  const publish = () => publishPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job: null, adapters: { instagram: stub, facebook: stub, youtube: stub } });
  const reconcile = () => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
  return { ...ctx, platforms, reached, publish, reconcile };
}

/** The end every path must reach: untouched text, manual check, a plain sentence, nothing called or queued. */
function assertWaitsForHim(ctx, raw = BROKEN) {
  const post = postRow(ctx.db, ctx.postId);
  assert.equal(post.state, 'needs_reconciliation');
  assert.equal(post.upload_session_json, raw, 'the saved text is left as it is');
  assert.equal(needsManualCheck(post), true);
  assert.match(post.recovery_hint, /saved upload record of this post cannot be read.*paste its link/s);
  assert.match(post.recovery_hint, /"Record manual post"/, 'the button as the Studio names it');
  assert.equal(post.last_error, null);
  assert.deepEqual(ctx.reached, [], 'the publish step was never reached');
  assert.deepEqual(ctx.platforms.calls, [], 'no platform was called');
}

for (const platform of PLATFORMS) {
  test(`${platform}: publishing refuses an unreadable record before anything is sent`, async (t) => {
    const ctx = await broken(t, platform);
    const result = await ctx.publish();
    assert.equal(result.needsManualCheck, true, JSON.stringify(result));
    assertWaitsForHim(ctx);
    assert.equal(ctx.db.get('SELECT outcome FROM publish_attempts WHERE post_id = ?', ctx.postId).outcome, 'held');
  });

  test(`${platform}: reconciliation never reads it as "nothing on the platform"`, async (t) => {
    const ctx = await broken(t, platform, BROKEN, 'broken-recon');
    for (const state of ['needs_reconciliation', 'failed']) {
      ctx.db.run('UPDATE posts SET state = ? WHERE id = ?', state, ctx.postId);
      ctx.db.run("UPDATE jobs SET status = 'failed'");
      const result = await ctx.reconcile();
      assert.equal(result.needsManualCheck, true, JSON.stringify(result));
      assertWaitsForHim(ctx);
      assert.deepEqual(queued(ctx.db, ctx.postId), []);
    }
  });

  test(`${platform}: his link settles the post`, async (t) => {
    const ctx = await broken(t, platform, BROKEN, 'broken-link');
    await ctx.publish();
    const settled = recordManualPost(ctx.db, ctx.item.id, { platform, url: LINKS[platform] }, ctx.settings);
    assert.equal(settled.id, ctx.postId);
    assert.equal(settled.state, 'published');
    assert.equal(column(ctx.db, ctx.postId), BROKEN);
    assert.equal(postCoverInfo(ctx.db, settled).canApplyCover, false);
  });
}

test('every kind of unreadable text is refused, by the publish step and by reconciliation', async (t) => {
  const ctx = await broken(t, 'instagram', BROKEN, 'broken-kinds');
  for (const raw of UNREADABLE) {
    saveRaw(ctx.db, ctx.postId, raw);
    ctx.db.run("UPDATE posts SET state = 'scheduled' WHERE id = ?", ctx.postId);
    await ctx.publish();
    assertWaitsForHim(ctx, raw);
    await ctx.reconcile();
    assertWaitsForHim(ctx, raw);
    assert.deepEqual(postCoverInfo(ctx.db, postRow(ctx.db, ctx.postId)), { cover: null, coverId: null, canApplyCover: false, chosenCover: null }, raw);
  }
});

test('an empty record is nothing saved: it publishes as usual', async (t) => {
  for (const raw of [null, '', '{}']) {
    const ctx = await broken(t, 'instagram', raw, 'broken-empty');
    await ctx.publish();
    assert.deepEqual(ctx.reached, ['instagram'], String(raw));
    assert.equal(needsManualCheck({ state: 'needs_reconciliation', platform: 'instagram', upload_session_json: raw }), false);
  }
});

test('his own Retry in the manual check starts afresh', async (t) => {
  const ctx = await broken(t, 'instagram', BROKEN, 'broken-retry');
  await ctx.publish();
  const retried = retryPost(ctx.db, ctx.postId);
  assert.equal(retried.state, 'scheduled');
  assert.equal(retried.upload_session_json, null);
  await ctx.publish();
  assert.deepEqual(ctx.reached, ['instagram']);
});

for (const platform of PLATFORMS) {
  test(`${platform}: Retry on a failed post, Cancel, scheduling again and rescheduling all leave the text; publishing still refuses`, async (t) => {
    const ctx = await broken(t, platform, BROKEN, 'broken-paths');
    const later = new Date(Date.now() + 3600_000).toISOString();

    reschedule(ctx.db, ctx.settings, ctx.item.id, later);
    assert.equal(column(ctx.db, ctx.postId), BROKEN);
    cancelPost(ctx.db, ctx.postId);
    assert.equal(column(ctx.db, ctx.postId), BROKEN);
    // Scheduled again with a changed choice (cover; for Instagram the Trial Reel choice).
    if (platform === 'instagram') schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: [platform], options: { instagram: { trial: 'MANUAL' } } });
    else {
      await approveWithNewCover(ctx);
      schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: [platform] });
    }
    assert.equal(postRow(ctx.db, ctx.postId).state, 'scheduled');
    assert.equal(column(ctx.db, ctx.postId), BROKEN);
    ctx.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", ctx.postId);
    retryPost(ctx.db, ctx.postId);
    assert.equal(column(ctx.db, ctx.postId), BROKEN);

    await ctx.publish();
    assertWaitsForHim(ctx);
  });
}

test('his link also settles an unreadable post that never got to the manual check', async (t) => {
  const ctx = await broken(t, 'instagram', BROKEN, 'broken-failed-link');
  ctx.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", ctx.postId);
  const settled = recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: LINKS.instagram }, ctx.settings);
  assert.equal(settled.id, ctx.postId);
  assert.equal(settled.state, 'published');
});

test('Apply cover sends nothing and leaves an unreadable record', async (t) => {
  const platforms = fakePlatforms(t);
  const ctx = await reelPost('broken-cover', 'facebook');
  saveAccount(ctx.db, 'facebook', { status: 'connected', scopes: ['pages_manage_posts', 'pages_manage_engagement', 'pages_read_user_content'] });
  await approveWithNewCover(ctx);
  const approvalId = ctx.db.get('SELECT id FROM approvals WHERE content_id = ? AND revoked_at IS NULL', ctx.item.id).id;
  ctx.db.run("UPDATE posts SET state = 'published', remote_id = '9001', approval_id = ?, upload_session_json = ? WHERE id = ?", approvalId, BROKEN, ctx.postId);

  await assert.rejects(
    applyPostCover({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, expected: '20261022T010000Z/1A' }),
    /saved upload record of this post cannot be read/,
  );

  assert.deepEqual(platforms.calls, []);
  assert.equal(column(ctx.db, ctx.postId), BROKEN);
});

// A YouTube video the app already has the id of is asked about by that id: nothing is uploaded and the text stays.
for (const [what, video, state] of [
  ['public', { status: { uploadStatus: 'processed', privacyStatus: 'public' } }, 'published'],
  ['still processing', { status: { uploadStatus: 'uploaded', privacyStatus: 'public' } }, 'needs_reconciliation'],
]) {
  test(`the YouTube check of a video that is ${what} leaves an unreadable record as it is`, async (t) => {
    const platforms = fakePlatforms(t);
    platforms.ytVideo = video;
    const ctx = await reelPost('broken-verify', 'youtube');
    ctx.db.run("UPDATE posts SET state = 'processing_remote', remote_id = 'yt1', remote_url = 'https://www.youtube.com/shorts/yt1', upload_session_json = ? WHERE id = ?", BROKEN, ctx.postId);

    const result = await verifyScheduledPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });

    assert.equal(result.state, state, JSON.stringify(result));
    assert.equal(column(ctx.db, ctx.postId), BROKEN);
    assert.deepEqual(platforms.calls, ['yt.status']);
    assert.deepEqual(jobsOf(ctx.db, 'publish.verify', ctx.postId), [], 'no check repeats for ever');
    // The app knows this video is on YouTube: no Retry is offered, "Check platform" asks about it again.
    assert.equal(needsManualCheck(postRow(ctx.db, ctx.postId)), false);
    if (state === 'needs_reconciliation') {
      assert.throws(() => retryPost(ctx.db, ctx.postId), /being reconciled/);
      platforms.ytVideo = { status: { uploadStatus: 'processed', privacyStatus: 'public' } };
      assert.equal((await reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId })).state, 'published');
    }
  });
}

test('a failed YouTube video with an id and an unreadable record is never sent again; Check platform asks about it', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.ytVideo = { status: { uploadStatus: 'processed', privacyStatus: 'public' } };
  const ctx = await reelPost('broken-youtube-id', 'youtube');
  ctx.db.run("UPDATE posts SET state = 'failed', remote_id = 'yt1', upload_session_json = ? WHERE id = ?", BROKEN, ctx.postId);
  const check = () => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });

  const first = await check();
  assert.equal(first.needsManualCheck, false, JSON.stringify(first));
  assert.match(postRow(ctx.db, ctx.postId).recovery_hint, /cannot be read.*Check platform/s);
  assert.equal((await check()).state, 'published');
  assert.equal(column(ctx.db, ctx.postId), BROKEN);
  assert.deepEqual(platforms.calls, ['yt.status']);
});
