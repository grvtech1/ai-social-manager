// An Instagram Reel sent straight to Meta whose outcome is in doubt: the post never ends as an ordinary failure while the Reel may
// be live, a new version is not sent beside it, and a Page that cannot be asked any more is no dead end. Nothing contacts Meta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { updateOps } from '../src/core/settings.js';
import { addVersion, approve, getVersion, reject } from '../src/content/store.js';
import { calledOn, directPost, jobsOf, meta, named, postRow, publishNow, saveRaw, secrets, sessionOf } from './instagram-direct-world.js';
import { fakeRenderAndQc } from './helpers.js';

const { cancelPost, needsManualCheck, reconcilePost, schedulePublishing } = await import('../src/publishing/publisher.js');
const { catchUpOffers } = await import('../src/publishing/catch-up.js');
const { checkEarlierUpload } = await import('../src/publishing/earlier-upload.js');
const { collectSnapshot } = await import('../src/analytics/collect.js');
const { fetchComments } = await import('../src/community/comments.js');

const now = () => new Date().toISOString();
const reconcile = (ctx, opts = {}) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, ...opts });
const publishes = () => meta.calls.filter((c) => c.name?.endsWith('.publish')).length;
const error = (code, message = 'no', http = 400) => ({ http, json: { error: { message, code } } });
const DEAD = error(190, 'Error validating access token');
const row = (ctx) => postRow(ctx.db, ctx.postId);
/** A saved upload whose publish request went out. */
const SENT = () => ({ containerId: 'c1', route: 'direct', uploaded: true, createdAt: now(), sendingAt: now() });
const onAccount = (patch = {}) => ({ id: 'ig-media-1', caption: meta.caption, permalink: 'https://www.instagram.com/reel/DIRECT1/', timestamp: now(), ...patch });
/** The slot was `hours` ago (the PC slept); the app's own rule then is "missed, he decides". */
const slept = (ctx, hours = 9) => ctx.db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', new Date(Date.now() - hours * 3600_000).toISOString(), ctx.postId);
const setState = (ctx, state) => ctx.db.run('UPDATE posts SET state = ? WHERE id = ?', state, ctx.postId);

/** He edits the video and approves the new version. */
async function newVersion(ctx) {
  const version = addVersion(ctx.db, ctx.item.id, getVersion(ctx.db, row(ctx).version_id).package, { createdBy: 'owner' });
  await fakeRenderAndQc(ctx.db, ctx.item.id, version.id);
  await approve(ctx.db, ctx.item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  return version;
}
const schedule = (ctx) => schedulePublishing(ctx.db, ctx.settings, ctx.item.id, { platforms: ['instagram'] });

// --- 1: after media_publish went out -------------------------------------------------------------------------------------------

const UNCLEAR = Object.fromEntries([1, 2, -1, -2].map((code) => [`400 with code ${code}`, error(code, 'An unknown error occurred')]));
UNCLEAR['200 without an id'] = { http: 200, json: {} };
UNCLEAR['a server error'] = error(2, 'server error', 500);
for (const [what, answer] of Object.entries(UNCLEAR)) {
  test(`media_publish answers ${what} although the Reel is live: looked up, recorded once, never a plain failure`, async () => {
    const ctx = await directPost('doubt-answer');
    meta.fb.publish = (side) => { side.published = true; return answer; };
    const { result } = await publishNow(ctx);
    assert.equal(result?.reconciling, true);
    assert.equal(row(ctx).state, 'needs_reconciliation');
    assert.equal(jobsOf(ctx.db, 'publish.reconcile', ctx.postId).length, 1);
    assert.equal((await reconcile(ctx)).state, 'published');
    assert.equal(publishes(), 1);
  });
}

test('the first answer was lost, and the second media_publish is refused as already published: looked up, not failed', async () => {
  const ctx = await directPost('doubt-already');
  meta.fb.publish = { lost: 'not made' };
  await publishNow(ctx);
  await reconcile(ctx);
  meta.fb.publish = (side) => { side.published = true; return error(9007, 'The media is already published'); };
  assert.equal((await publishNow(ctx)).result?.reconciling, true);
  assert.equal((await reconcile(ctx)).state, 'published');
  assert.deepEqual(calledOn('ig').filter((n) => /create|publish/.test(n)), []);
});

test('the PC slept past the slot after media_publish went out: Instagram is asked first', async () => {
  const live = await directPost('doubt-slept-live');
  saveRaw(live.db, live.postId, JSON.stringify(SENT()));
  slept(live);
  meta.fb.published = true;
  assert.equal((await publishNow(live)).result.reconciling, true);
  assert.equal(row(live).state, 'needs_reconciliation');
  assert.equal(jobsOf(live.db, 'publish.reconcile', live.postId).length, 1);
  assert.equal((await reconcile(live)).state, 'published');
  assert.equal(publishes(), 0);

  const not = await directPost('doubt-slept-not-live');
  saveRaw(not.db, not.postId, JSON.stringify(SENT()));
  slept(not);
  await publishNow(not);
  assert.equal((await reconcile(not)).state, 'missed', 'not live: hours late it still waits for him, as any missed slot');
  assert.equal(row(not).state, 'missed');
  assert.equal(publishes(), 0);
  assert.ok(sessionOf(not).sendingAt, 'the mark stays');
});

test('only the link of a live Reel cannot be read: not failed; found on the account with the Instagram token', async () => {
  const ctx = await directPost('doubt-permalink');
  meta.fb.media = error(100, 'Unsupported get request');
  meta.ig.recent = [onAccount()];
  assert.equal((await publishNow(ctx)).result?.reconciling, true);
  assert.equal((await reconcile(ctx)).state, 'published');
  assert.deepEqual([row(ctx).remote_id, row(ctx).remote_url], ['ig-media-1', 'https://www.instagram.com/reel/DIRECT1/']);
  assert.equal(publishes(), 1);

  const hidden = await directPost('doubt-permalink-hidden');
  meta.fb.media = error(100, 'Unsupported get request');
  await publishNow(hidden);
  assert.equal((await reconcile(hidden)).needsManualCheck, true, 'not found either: he pastes the link');
  assert.equal(publishes(), 1);
});

test('paused, stopped or offline after media_publish went out: waits and goes on as before', async () => {
  const ctx = await directPost('doubt-paused');
  saveRaw(ctx.db, ctx.postId, JSON.stringify(SENT()));
  meta.fb.status = 'IN_PROGRESS';
  const stop = setTimeout(() => updateOps(ctx.db, { paused: { publishing: true } }), 40);
  const { error: err } = await publishNow(ctx).finally(() => clearTimeout(stop));
  assert.equal(err?.paused, true);
  assert.equal(row(ctx).state, 'scheduled');
});

for (const state of ['failed', 'held_for_review']) {
  test(`NEVER twice: a new version is refused while the old post is ${state} and its Reel may be live`, async () => {
    for (const mark of [{ sendingAt: now() }, { mediaId: 'm1' }]) {
      const ctx = await directPost('doubt-new-version');
      saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'c1', route: 'direct', uploaded: true, ...mark }));
      setState(ctx, state);
      await newVersion(ctx);
      assert.throws(() => schedule(ctx), (err) => /may already be there/.test(err.message) && /Cancel/.test(err.hint) && !/null/.test(err.message));
      cancelPost(ctx.db, ctx.postId);
      assert.equal(schedule(ctx).length, 1, 'he looked and cancelled the old one: free again');
    }
  });
}

test('NEVER twice: a new version already waiting is held when its turn comes', async () => {
  const ctx = await directPost('doubt-new-version-queued');
  setState(ctx, 'failed');
  await newVersion(ctx);
  ctx.db.run("UPDATE jobs SET status = 'cancelled' WHERE type = 'publish.post'");
  const old = ctx.postId;
  [ctx.postId] = schedule(ctx);
  saveRaw(ctx.db, old, JSON.stringify(SENT()));
  assert.equal((await publishNow(ctx)).result.refused, true);
  assert.deepEqual([row(ctx).state, publishes(), named('fb.create').length], ['failed', 0, 0]);
  assert.match(row(ctx).last_error, /may already be there/);
});

for (const state of ['missed', 'scheduled']) {
  test(`NEVER twice: an edit does not cancel away a ${state} post whose Reel may be live: it waits for his check`, async () => {
    const ctx = await directPost('doubt-edit');
    saveRaw(ctx.db, ctx.postId, JSON.stringify(SENT()));
    setState(ctx, state);
    await newVersion(ctx);
    assert.equal(needsManualCheck(row(ctx)), true);
    assert.match(row(ctx).recovery_hint, /Not on my account/);
    assert.throws(() => schedule(ctx), /waits for your check/);
    cancelPost(ctx.db, ctx.postId, { notOnAccount: true });
    assert.equal(schedule(ctx).length, 1);
  });
}

test('a rejected video, or one whose approval was taken back at the last moment, keeps the same check', async () => {
  const rejected = await directPost('doubt-reject');
  saveRaw(rejected.db, rejected.postId, JSON.stringify(SENT()));
  setState(rejected, 'missed');
  rejected.db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", rejected.item.id);
  reject(rejected.db, rejected.item.id, { reason: 'again' });
  assert.equal(needsManualCheck(row(rejected)), true);

  const { stoppedBeforeUpload } = await import('../src/publishing/publisher.js');
  const revoked = await directPost('doubt-revoked');
  saveRaw(revoked.db, revoked.postId, JSON.stringify(SENT()));
  revoked.db.run('UPDATE approvals SET revoked_at = ? WHERE id = ?', now(), revoked.approval.id);
  assert.equal(stoppedBeforeUpload(revoked.db, row(revoked), revoked.approval.id), true);
  assert.equal(needsManualCheck(row(revoked)), true);
});

test('the same version is not blocked by its own saved upload: it goes on with that container', async () => {
  const ctx = await directPost('doubt-same-version');
  saveRaw(ctx.db, ctx.postId, JSON.stringify(SENT()));
  setState(ctx, 'failed');
  ctx.db.run("UPDATE jobs SET status = 'failed' WHERE type = 'publish.post'");
  ctx.db.run('INSERT INTO publish_attempts (post_id, attempt_no, started_at, outcome) VALUES (?, 1, ?, ?)', ctx.postId, now(), 'failed');
  ctx.db.run('UPDATE posts SET attempts = 1 WHERE id = ?', ctx.postId);
  assert.deepEqual(schedule(ctx), [ctx.postId]);
  assert.equal((await publishNow(ctx)).result.state, 'published');
  assert.deepEqual([named('fb.create').length, named('fb.publish')[0].body.creation_id], [0, 'c1']);
});

test('no catch-up offer for a missed post whose Reel may be live', async () => {
  const offers = async (session) => {
    const ctx = await directPost('doubt-offer');
    saveRaw(ctx.db, ctx.postId, JSON.stringify(session));
    setState(ctx, 'missed');
    ctx.db.run("INSERT INTO publish_attempts (post_id, attempt_no, started_at, finished_at, outcome, error) VALUES (?, 1, ?, ?, 'missed', 'slept')", ctx.postId, now(), now());
    ctx.db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'publish.post'");
    return catchUpOffers(ctx.db, ctx.settings, Date.now() + 1000).length;
  };
  assert.equal(await offers({ containerId: 'c1', route: 'direct', uploaded: true }), 1);
  assert.equal(await offers(SENT()), 0);
});

// --- 2: the Page's token died after the Reel went out ---------------------------------------------------------------------------

const pageDies = () => Object.assign(meta.fb, { refused: DEAD, media: DEAD, search: DEAD });

test('the Page token died after media_publish: the check goes on with the Instagram token and finds the Reel', async () => {
  for (const session of [SENT(), { ...SENT(), mediaId: 'fb-media-1' }]) {
    const ctx = await directPost('dead-page-found');
    saveRaw(ctx.db, ctx.postId, JSON.stringify(session));
    setState(ctx, 'needs_reconciliation');
    pageDies();
    meta.ig.recent = [onAccount()];
    assert.equal((await reconcile(ctx)).state, 'published');
    assert.equal(row(ctx).remote_id, 'ig-media-1');
    assert.equal(publishes(), 0);
  }
});

test('the Page token died and the Reel is not found, or cannot be searched: he looks, nothing is sent', async () => {
  const ctx = await directPost('dead-page-not-found');
  saveRaw(ctx.db, ctx.postId, JSON.stringify(SENT()));
  pageDies();
  const { result } = await publishNow(ctx);
  assert.equal(result.reconciling, true);
  assert.match(row(ctx).last_error, /Facebook Page/);
  assert.doesNotMatch(row(ctx).last_error, /Instagram access token/);
  assert.equal((await reconcile(ctx)).needsManualCheck, true);
  assert.equal(needsManualCheck(row(ctx)), true);

  const both = await directPost('dead-both');
  saveRaw(both.db, both.postId, JSON.stringify(SENT()));
  setState(both, 'needs_reconciliation');
  pageDies();
  meta.ig.recentFails = DEAD;
  await assert.rejects(reconcile(both), /Instagram access token/);
  assert.equal(needsManualCheck(row(both)), true);
  assert.equal(publishes(), 0);
});

test('a passing problem at Facebook is not a dead Page: the check asks again later', async () => {
  const ctx = await directPost('dead-page-5xx');
  saveRaw(ctx.db, ctx.postId, JSON.stringify(SENT()));
  setState(ctx, 'needs_reconciliation');
  meta.fb.refused = error(2, 'server error', 500);
  await assert.rejects(reconcile(ctx), (err) => err.retryable === true);
  assert.deepEqual(named('ig.recent'), []);
});

test('an earlier direct upload whose Page token died: searched with the Instagram token, else he looks', async () => {
  const ctx = await directPost('dead-page-earlier');
  const ask = (earlier) => checkEarlierUpload({ platform: 'instagram', db: ctx.db, secrets, settings: ctx.settings, earlier: { containerId: 'c3', route: 'direct', ...earlier }, caption: meta.caption, lookup: { sinceIso: new Date(0).toISOString() } });
  pageDies();
  assert.deepEqual(await ask({}), { notPublished: true });
  assert.ok((await ask({ sendingAt: now() })).unsure);
  meta.ig.recent = [onAccount()];
  for (const mark of [{ sendingAt: now() }, { mediaId: 'fb-media-1' }]) assert.deepEqual(await ask(mark), { found: { remoteId: 'ig-media-1', url: 'https://www.instagram.com/reel/DIRECT1/' } });
});

// --- 3: nothing can be live, so today's way takes over ----------------------------------------------------------------------------

const TAKES_OVER = {
  'the Page token dies while the video is processed': () => { meta.fb.refused = DEAD; },
  'media_publish is not allowed (10)': () => { meta.fb.publish = error(10, 'not allowed'); },
  'media_publish is not allowed (200)': () => { meta.fb.publish = error(200, 'not allowed', 403); },
};
for (const [what, trouble] of Object.entries(TAKES_OVER)) {
  test(`${what}: today's way takes over in the same run, one Reel, and the direct container is never published later`, async () => {
    const ctx = await directPost('over');
    trouble();
    const { result, error: err } = await publishNow(ctx);
    assert.equal(err, undefined, err?.message);
    assert.equal(result.state, 'published');
    assert.equal(named('ig.publish').length, 1);
    const direct = named('fb.create').length;
    assert.equal(direct, 1);
    assert.doesNotMatch(JSON.stringify(row(ctx)), /fb-ctr/, 'the container is named nowhere any more');
    assert.match(ctx.logs.join('\n'), /usual way/);
  });
}

test('the upload connection is cut every time: twice the direct way, then today\'s way', async () => {
  const ctx = await directPost('over-resets');
  const cut = setInterval(() => { meta.dropAfter = 1; }, 1);
  meta.dropAfter = 1;
  try {
    assert.equal((await publishNow(ctx)).result.reconciling, true, 'the first time it goes on later');
    meta.fb.status = 'IN_PROGRESS';
    assert.equal((await reconcile(ctx)).resumed, true);
    const { result, error: err } = await publishNow(ctx);
    assert.equal(err, undefined, err?.message);
    assert.equal(result.state, 'published');
  } finally { clearInterval(cut); }
  assert.deepEqual([named('fb.publish').length, named('ig.publish').length, named('fb.create').length], [0, 1, 1]);
});

test('Meta cannot make the container twice in a row, also with a look-up in between: today\'s way, and it stays there', async () => {
  const ctx = await directPost('over-create');
  meta.fb.create = error(2, 'server error', 500);
  meta.ig.create = error(2, 'server error', 500);
  assert.equal((await publishNow(ctx)).result.retrying, true);
  setState(ctx, 'needs_reconciliation');
  ctx.db.run("UPDATE jobs SET status = 'cancelled' WHERE type = 'publish.post' AND status = 'queued'");
  assert.equal((await reconcile(ctx)).resumed, true, 'nothing on the account');
  await publishNow(ctx);
  assert.deepEqual([named('fb.create').length, named('ig.create').length], [2, 1]);
  meta.ig.create = null;
  assert.equal((await publishNow(ctx)).result.state, 'published');
  assert.equal(named('fb.create').length, 2, 'not tried a third time');
});

// --- 4: another post's Reel ---------------------------------------------------------------------------------------------------------

/** Another video's published Reel with the same caption: its id differs between the two hosts, its link does not. */
function otherReel(ctx) {
  const mine = row(ctx);
  ctx.db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) SELECT 'other', 'Other', 'published', created_at, updated_at FROM content_items WHERE id = ?", ctx.item.id);
  ctx.db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, created_at, updated_at)
    VALUES ('post_other', 'other', 'instagram', ?, ?, 'published', 'publish', 'ig-other', 'https://www.instagram.com/reel/OTHER1/', ?, ?)`, mine.version_id, mine.approval_id, now(), now());
  return { id: 'fb-other', caption: meta.caption, permalink: 'https://www.instagram.com/p/OTHER1/', timestamp: new Date(Date.now() + 1000).toISOString() };
}

test('the look-up never takes another post\'s Reel for this one, although its id is another on this host', async () => {
  const ctx = await directPost('exclude');
  const other = otherReel(ctx);
  saveRaw(ctx.db, ctx.postId, JSON.stringify(SENT()));
  setState(ctx, 'needs_reconciliation');
  Object.assign(meta.fb, { published: true, recent: [other] });
  assert.equal((await reconcile(ctx)).needsManualCheck, true);
  meta.fb.recent = [other, onAccount({ id: 'fb-media-1' })];
  assert.equal((await reconcile(ctx)).state, 'published');
  assert.equal(row(ctx).remote_url, 'https://www.instagram.com/reel/DIRECT1/');
});

test('an earlier upload is not taken for another post\'s Reel either', async () => {
  const ctx = await directPost('exclude-earlier');
  const other = otherReel(ctx);
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ earlier: SENT() }));
  Object.assign(meta.fb, { published: true, recent: [other] });
  assert.equal((await publishNow(ctx)).result.reconciling, true);
  assert.notEqual(row(ctx).remote_url, 'https://www.instagram.com/p/OTHER1/');
});

// --- 5: the id for numbers and comments ---------------------------------------------------------------------------------------------

test('one failed look-up of the id is tried again', async () => {
  const ctx = await directPost('id-once');
  let asked = 0;
  meta.ig.recentFails = () => { asked += 1; return asked === 1 ? { http: 500, json: {} } : null; };
  await publishNow(ctx);
  assert.equal(row(ctx).remote_id, 'ig-media-1');
});

test('an id that could not be looked up: the shortcode is kept, comments wait for it, and the collector turns it into the id', async () => {
  for (const change of [{ recentFails: { http: 500, json: {} } }, { recent: [] }]) {
    const ctx = await directPost('id-later');
    const { recent } = meta.ig;
    Object.assign(meta.ig, change);
    assert.equal((await publishNow(ctx)).result.state, 'published');
    assert.equal(row(ctx).remote_id, 'DIRECT1');
    const before = meta.calls.length;
    const settings = { ...ctx.settings, community: { ...ctx.settings.community, fetchComments: true } };
    assert.deepEqual(await fetchComments({ db: ctx.db, secrets, settings }), { added: 0, failed: 0 });
    assert.equal(meta.calls.length, before, 'nothing is asked with a wrong id');
    Object.assign(meta.ig, { recentFails: null, recent });
    await collectSnapshot({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, label: '24h' }).catch(() => {});
    assert.equal(row(ctx).remote_id, 'ig-media-1');
  }
});

test('an adopted earlier Reel whose id was not found never leaves a saved upload that would be sent again', async () => {
  const ctx = await directPost('id-adopted');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ earlier: SENT() }));
  meta.fb.published = true;
  meta.ig.recent = [];
  assert.equal((await publishNow(ctx)).result.state, 'published');
  assert.equal(row(ctx).remote_id, 'DIRECT1');
  setState(ctx, 'needs_reconciliation');
  assert.equal((await reconcile(ctx)).state, 'published');
  assert.deepEqual([publishes(), named('fb.create').length, named('ig.create').length], [0, 0, 0]);
});
