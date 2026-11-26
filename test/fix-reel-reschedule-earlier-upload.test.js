// A post scheduled again with a new cover or Trial Reel choice: the earlier upload is looked up on the platform before
// anything new is sent. Published or scheduled there: adopted when found, else his manual check. A check that fails
// sends nothing. Only a clear "not published" starts a new upload.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatforms, secrets, reelPost, runPublishJob, failedTry, approveWithNewCover, postRow, jobsOf, captionOf } from './reel-publish-world.js';
import { schedulePublishing, publishPost, reconcilePost, needsManualCheck, recordManualPost, retryPost } from '../src/publishing/publisher.js';
import { cancelItem } from '../src/content/store.js';

const LINKS = Object.freeze({ instagram: 'https://www.instagram.com/reel/ABC123xyz/', facebook: 'https://www.facebook.com/reel/1234567890' });
const OLD = Object.freeze({
  instagram: { containerId: 'ctr-old', uploaded: true },
  facebook: { videoId: '9001', uploaded: true, finishSent: true },
});
const session = (db, postId) => JSON.parse(postRow(db, postId).upload_session_json);
const queued = (db, postId, type = 'publish.post') => jobsOf(db, type, postId).filter((j) => j.status === 'queued');
const check = (ctx) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });

/** His change of mind: Instagram a Trial Reel instead of a normal one, Facebook a newly chosen cover. */
async function scheduleAgain(ctx, platform, when = {}) {
  if (platform === 'facebook') await approveWithNewCover(ctx);
  const options = platform === 'instagram' ? { instagram: { trial: 'MANUAL' } } : {};
  schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: [platform], options, ...when });
}

/** A failed post whose earlier try saved `earlier`, scheduled again with the changed choice. */
async function rescheduled(t, platform, { earlier = OLD[platform], name = 'again' } = {}) {
  const platforms = fakePlatforms(t);
  const ctx = await reelPost(`${platform}-${name}`, platform);
  failedTry(ctx.db, ctx.postId, earlier);
  await scheduleAgain(ctx, platform);
  return { ...ctx, platforms };
}

const found = (ctx, id = 'media-old') => [{ id, caption: captionOf(ctx.db, ctx.postId), permalink: `https://www.instagram.com/reel/${id}/`, timestamp: new Date().toISOString() }];

for (const platform of ['instagram', 'facebook']) {
  test(`${platform}: scheduling again with a changed choice keeps the earlier upload to be checked, twice over`, async (t) => {
    const ctx = await rescheduled(t, platform);
    assert.deepEqual(session(ctx.db, ctx.postId), { earlier: OLD[platform] });
    // Changed back before the publish step ran: the same earlier upload still waits to be checked (never nested or lost).
    ctx.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", ctx.postId);
    schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: [platform] });
    assert.deepEqual(session(ctx.db, ctx.postId), { earlier: OLD[platform] });
    assert.deepEqual(ctx.platforms.calls, [], 'scheduling itself calls no platform');
  });

  test(`${platform}: scheduling again when nothing was ever made on the platform starts clean`, async (t) => {
    const ctx = await rescheduled(t, platform, { earlier: {}, name: 'clean' });
    assert.equal(postRow(ctx.db, ctx.postId).upload_session_json, null);
  });
}

// ── what stops the upload ────────────────────────────────────────────────────

const fbPhase = (publishing_phase, extra = {}) => ({ video_status: 'processing', publishing_phase, ...extra });
const STOPS = [
  ['instagram', 'published but not found by the search', (w) => { w.containers['ctr-old'] = 'PUBLISHED'; }],
  ['instagram', 'a status that is neither published nor not', (w) => { w.containers['ctr-old'] = 'SOMETHING_NEW'; }],
  ['instagram', 'an answer without a status', (w) => { w.status = { http: 200, body: {} }; }],
  ['instagram', 'a status check that fails', (w) => { w.status = { http: 500 }; }],
  ['instagram', 'a status check that is refused', (w) => { w.status = { http: 400 }; }],
  ['instagram', 'a search that fails', (w) => { w.containers['ctr-old'] = 'FINISHED'; w.search = { http: 500 }; }],
  ['instagram', 'a search answer without a list', (w) => { w.containers['ctr-old'] = 'FINISHED'; w.search = { http: 200, body: {} }; }],
  ['facebook', 'a Reel still being published', (w) => { w.fbStatus = fbPhase({ status: 'in_progress' }); }],
  ['facebook', 'an answer that says nothing about publishing', (w) => { w.fbStatus = { video_status: 'processing' }; }],
  ['facebook', 'a finish Facebook accepted that its status does not show', (w) => { w.fbStatus = fbPhase({ status: 'not_started' }); }, { videoId: '9001', uploaded: true, finishSent: true, finished: true }],
  // A finish that went out may still take effect: no status of that video counts as "not published".
  ['facebook', 'a finish that was sent and the status does not show', (w) => { w.fbStatus = fbPhase({ status: 'not_started', publish_status: 'draft' }); }],
  ['facebook', 'a finish that was sent, on a video Facebook now reports as failed', (w) => { w.fbStatus = { video_status: 'upload_failed' }; }],
  ['facebook', 'a status check that fails', (w) => { w.status = { http: 500 }; }],
  ['facebook', 'a status check that is refused', (w) => { w.status = { http: 400 }; }],
];

for (const [platform, what, arrange, earlier] of STOPS) {
  test(`${platform}: ${what} — nothing is sent; the platform check ends in his manual check`, async (t) => {
    const ctx = await rescheduled(t, platform, { earlier, name: 'stop' });
    arrange(ctx.platforms);

    const { result, error } = await runPublishJob(ctx);

    assert.deepEqual(ctx.platforms.sent(), []);
    assert.equal(error, undefined, error?.message);
    assert.equal(result.reconciling, true, JSON.stringify(result));
    assert.equal(postRow(ctx.db, ctx.postId).state, 'needs_reconciliation');
    assert.match(postRow(ctx.db, ctx.postId).last_error, /^Not uploaded again: /);
    assert.equal(queued(ctx.db, ctx.postId, 'publish.reconcile').length, 1);

    await check(ctx).catch((err) => assert.match(err.message, /Instagram|Facebook/));

    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'needs_reconciliation');
    assert.equal(needsManualCheck(post), true, 'link or Retry are open');
    assert.match(post.recovery_hint, /paste its link/);
    assert.match(post.recovery_hint, /"Record manual post"/, 'the button as the Studio names it');
    assert.equal(post.last_error, null, 'only the check\'s own words show (an old error would add its own advice)');
    assert.deepEqual(session(ctx.db, ctx.postId).earlier, earlier ?? OLD[platform], 'the earlier upload is not forgotten');
    assert.deepEqual(ctx.platforms.sent(), []);
    assert.deepEqual(queued(ctx.db, ctx.postId), []);

    const settled = recordManualPost(ctx.db, ctx.item.id, { platform, url: LINKS[platform] }, ctx.settings);
    assert.equal(settled.id, ctx.postId);
    assert.equal(settled.state, 'published');
  });
}

// ── what is adopted ──────────────────────────────────────────────────────────

const ADOPTS = [
  ['instagram', 'a published container found by the search', (w, ctx) => { w.containers['ctr-old'] = 'PUBLISHED'; w.media = found(ctx); }, 'media-old'],
  ['instagram', 'a Reel the search finds although the container still says ready', (w, ctx) => { w.containers['ctr-old'] = 'FINISHED'; w.media = found(ctx); }, 'media-old'],
  ['instagram', 'a saved media id', () => {}, 'media-saved', { containerId: 'ctr-old', mediaId: 'media-saved' }],
  ['facebook', 'a published Reel', () => {}, '9001'],
  ['facebook', 'a Reel scheduled on Facebook', (w) => { w.fbStatus = fbPhase({ status: 'not_started', publish_status: 'scheduled' }); }, '9001'],
];

for (const [platform, what, arrange, remoteId, earlier] of ADOPTS) {
  test(`${platform}: ${what} is recorded as this post, with nothing uploaded`, async (t) => {
    const ctx = await rescheduled(t, platform, { earlier, name: 'adopt' });
    arrange(ctx.platforms, ctx);

    const { result, error } = await runPublishJob(ctx);

    assert.equal(error, undefined, error?.message);
    assert.equal(result.state, 'published', JSON.stringify(result));
    assert.deepEqual(ctx.platforms.sent(), []);
    const post = postRow(ctx.db, ctx.postId);
    assert.equal(post.state, 'published');
    assert.equal(post.remote_id, remoteId);
    assert.ok(post.remote_url);
    assert.match(post.recovery_hint, /was not uploaded again/);
    assert.equal(ctx.db.get('SELECT state FROM content_items WHERE id = ?', ctx.item.id).state, 'published');
  });
}

// The record of an adopted post names it, so a failure right after can never send anything of that upload again.
const LATER = [
  ['instagram', (w, ctx) => { w.containers['ctr-old'] = 'FINISHED'; w.media = found(ctx); }, OLD.instagram, { containerId: 'ctr-old', uploaded: true, mediaId: 'media-old' }],
  // (published on Facebook although this record never sent a finish: by hand, from the draft)
  ['facebook', () => {}, { videoId: '9001', uploaded: true }, { videoId: '9001', uploaded: true, finishSent: true, finished: true }],
];
const failAfterRecording = (db) => db.exec("CREATE TRIGGER later_failure BEFORE INSERT ON topic_history BEGIN SELECT RAISE(ABORT, 'the disk failed'); END");

for (const [platform, arrange, earlier, record] of LATER) {
  test(`${platform}: a failure after the earlier upload was adopted: Retry sends nothing of it again`, async (t) => {
    const ctx = await rescheduled(t, platform, { earlier, name: 'later' });
    arrange(ctx.platforms, ctx);
    failAfterRecording(ctx.db);

    const { error } = await runPublishJob(ctx);

    assert.match(error?.message ?? '', /the disk failed/);
    assert.equal(postRow(ctx.db, ctx.postId).state, 'failed');
    assert.deepEqual(session(ctx.db, ctx.postId), record);
    ctx.db.exec('DROP TRIGGER later_failure');
    retryPost(ctx.db, ctx.postId);
    const result = await publishPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job: null });
    assert.equal(result.state, 'published', JSON.stringify(result));
    assert.deepEqual(ctx.platforms.sent(), []);
  });

  test(`${platform}: "Check platform" writes the same record for an earlier upload it finds`, async (t) => {
    const ctx = await failedUnchecked(t, platform, 'later-recon');
    ctx.db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ earlier }), ctx.postId);
    arrange(ctx.platforms, ctx);
    failAfterRecording(ctx.db);

    await assert.rejects(check(ctx), /the disk failed/);

    assert.deepEqual(session(ctx.db, ctx.postId), record);
    assert.deepEqual(ctx.platforms.sent(), []);
  });
}

// ── what allows a new upload ─────────────────────────────────────────────────

const CLEAR = [
  ...['FINISHED', 'IN_PROGRESS', 'ERROR', 'EXPIRED'].map((code) => ['instagram', `a container that is ${code} and no Reel found`, (w) => { w.containers['ctr-old'] = code; }]),
  ['facebook', 'a Reel whose publishing never started', (w) => { w.fbStatus = fbPhase({ status: 'not_started' }); }, { videoId: '9001', uploaded: true }],
  ['facebook', 'a Reel Facebook could not take, its finish never sent', (w) => { w.fbStatus = { video_status: 'upload_failed' }; }, { videoId: '9001', uploaded: true }],
];

for (const [platform, what, arrange, earlier] of CLEAR) {
  test(`${platform}: ${what} — one new upload goes out`, async (t) => {
    const ctx = await rescheduled(t, platform, { earlier, name: 'clear' });
    arrange(ctx.platforms);

    const { result, error } = await runPublishJob(ctx);

    assert.equal(error, undefined, error?.message);
    assert.equal(result.state, 'published', JSON.stringify(result));
    const starts = platform === 'instagram' ? 'ig.create' : 'fb.start';
    const finishes = platform === 'instagram' ? 'ig.publish' : 'fb.finish';
    assert.equal(ctx.platforms.count(starts), 1);
    assert.equal(ctx.platforms.count(finishes), 1);
    assert.ok(ctx.platforms.calls.indexOf(platform === 'instagram' ? 'ig.status' : 'fb.status') < ctx.platforms.calls.indexOf(starts), 'checked first');
    assert.equal('earlier' in session(ctx.db, ctx.postId), false);
    assert.equal(postRow(ctx.db, ctx.postId).remote_id, platform === 'instagram' ? 'media-new' : '9002');
  });
}

test('a Cancel pressed while the earlier upload is being checked still stops the new upload', async (t) => {
  const ctx = await rescheduled(t, 'instagram', { name: 'cancel' });
  ctx.platforms.containers['ctr-old'] = 'EXPIRED';
  ctx.platforms.onCall = (route) => { if (route === 'ig.search') cancelItem(ctx.db, ctx.item.id); };

  const { result } = await runPublishJob(ctx);

  assert.equal(result.cancelled, true, JSON.stringify(result));
  assert.deepEqual(ctx.platforms.sent(), []);
});

test('after the manual check his Retry uploads afresh', async (t) => {
  const ctx = await rescheduled(t, 'instagram', { name: 'retry' });
  ctx.platforms.containers['ctr-old'] = 'PUBLISHED';
  await runPublishJob(ctx);
  await check(ctx);

  assert.equal(retryPost(ctx.db, ctx.postId).upload_session_json, null);
  const result = await publishPost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, job: null });

  assert.equal(result.state, 'published');
  assert.equal(ctx.platforms.count('ig.create'), 1);
});

// ── "Check platform" and reconciliation use the same rule ────────────────────

/** The earlier upload still unchecked on a post that failed again (for example the check kept failing). */
async function failedUnchecked(t, platform, name) {
  const ctx = await rescheduled(t, platform, { name });
  ctx.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", ctx.postId);
  ctx.db.run("UPDATE jobs SET status = 'failed' WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?", ctx.postId);
  return ctx;
}

for (const platform of ['instagram', 'facebook']) {
  test(`${platform}: "Check platform" on an unchecked post adopts the earlier upload when it is live`, async (t) => {
    const ctx = await failedUnchecked(t, platform, 'recon-live');
    if (platform === 'instagram') { ctx.platforms.containers['ctr-old'] = 'PUBLISHED'; ctx.platforms.media = found(ctx); }

    const checked = await check(ctx);

    assert.equal(checked.state, 'published', JSON.stringify(checked));
    assert.equal(postRow(ctx.db, ctx.postId).remote_id, platform === 'instagram' ? 'media-old' : '9001');
    assert.deepEqual(ctx.platforms.sent(), []);
  });
}

test('"Check platform" on an unchecked post never takes "the search found nothing" for a published container', async (t) => {
  const ctx = await failedUnchecked(t, 'instagram', 'recon-unsure');
  ctx.platforms.containers['ctr-old'] = 'PUBLISHED';

  const checked = await check(ctx);

  assert.equal(checked.needsManualCheck, true, JSON.stringify(checked));
  assert.deepEqual(queued(ctx.db, ctx.postId), []);
  assert.deepEqual(session(ctx.db, ctx.postId).earlier, OLD.instagram);
});

test('"Check platform" with a clear "not published": the usual rule (again within the grace, else missed)', async (t) => {
  const ctx = await failedUnchecked(t, 'instagram', 'recon-clear');
  ctx.platforms.containers['ctr-old'] = 'EXPIRED';
  const checked = await check(ctx);
  assert.equal(checked.resumed, true, JSON.stringify(checked));
  assert.equal(postRow(ctx.db, ctx.postId).upload_session_json, null);
  assert.equal(queued(ctx.db, ctx.postId).length, 1);
  assert.deepEqual(ctx.platforms.sent(), []);
});

test('a check left over from before never moves a post scheduled for later', async (t) => {
  const platforms = fakePlatforms(t);
  const ctx = await reelPost('recon-future');
  failedTry(ctx.db, ctx.postId, OLD.instagram);
  const at = new Date(Date.now() + 24 * 3600_000).toISOString();
  await scheduleAgain(ctx, 'instagram', { at });

  const checked = await check(ctx);

  assert.equal(checked.state, 'scheduled', JSON.stringify(checked));
  assert.equal(postRow(ctx.db, ctx.postId).scheduled_at, at);
  assert.deepEqual(session(ctx.db, ctx.postId), { earlier: OLD.instagram });
  assert.deepEqual(platforms.calls, []);
});
