// An Instagram Reel straight to Meta: the file itself goes up with the Facebook Page's token, no temporary link. Today's way
// takes over only when Meta refused before anything could be live, and never when a Reel may be out. Nothing contacts Meta.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { IG_ID, PAGE_TOKEN, calledOn, connectDirect, directPost, jobsOf, meta, named, postRow, publishNow, resetMeta, saveRaw, secrets, sessionOf } from './instagram-direct-world.js';
import { paths } from '../src/config.js';

const { reconcilePost } = await import('../src/publishing/publisher.js');
const { instagramPublish } = await import('../src/publishing/instagram.js');
const { checkEarlierUpload } = await import('../src/publishing/earlier-upload.js');
const { settingsFor } = await import('./helpers.js');
const reconcile = (ctx) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });
const publishes = () => meta.calls.filter((c) => c.name?.endsWith('.publish')).length;
const REFUSED = { http: 400, json: { error: { message: 'Unsupported post request', code: 100 } } };
const DEAD = { http: 400, json: { error: { message: 'Error validating access token', code: 190 } } };

test('direct: the file goes to Meta with the Page token, no temporary link, and only the parameters Meta lists', async () => {
  const ctx = await directPost('direct-happy');
  const { result, error } = await publishNow(ctx);
  assert.equal(error, undefined, error?.message);
  assert.equal(result.state, 'published');
  const [create] = named('fb.create');
  assert.equal(create.user, IG_ID);
  assert.equal(create.token, PAGE_TOKEN);
  const { access_token: _t, is_ai_generated: _ai, ...params } = create.body;
  assert.deepEqual(params, { media_type: 'REELS', caption: meta.caption, thumb_offset: String(ctx.settings.publishing.instagram.thumbOffsetMs), upload_type: 'resumable' });
  assert.deepEqual(meta.uploads, [{ offset: 0, size: ctx.size, length: ctx.size, auth: `OAuth ${PAGE_TOKEN}`, bytes: ctx.size }]);
  assert.ok([...named('fb.status'), ...named('fb.quota'), ...named('fb.publish'), ...named('fb.media')].every((c) => c.token === PAGE_TOKEN));
  assert.equal(publishes(), 1);
  assert.equal(ctx.tunnel.opened, 0, 'no temporary link');
  assert.deepEqual(calledOn('ig').filter((n) => /create|publish/.test(n)), []);
});

test('direct: the post keeps the id the Instagram Login token knows; when it cannot be looked up, the shortcode (never the direct id)', async () => {
  const known = await directPost('direct-id');
  await publishNow(known);
  assert.equal(postRow(known.db, known.postId).remote_id, 'ig-media-1');
  assert.notEqual(named('ig.recent')[0].token, PAGE_TOKEN);

  for (const change of [{ recentFails: { http: 500, json: {} } }, { recent: [] }]) {
    const ctx = await directPost('direct-id-unknown');
    Object.assign(meta.ig, change);
    const { result, error } = await publishNow(ctx);
    assert.equal(error, undefined, error?.message);
    assert.equal(result.state, 'published');
    assert.equal(postRow(ctx.db, ctx.postId).remote_id, 'DIRECT1');
  }
});

test('direct: a Reel that is not in the account\'s list yet is looked up again before its shortcode is kept', async () => {
  const ctx = await directPost('direct-id-late');
  meta.ig.recentLate = 2;
  await publishNow(ctx);
  assert.equal(postRow(ctx.db, ctx.postId).remote_id, 'ig-media-1');
});

test('not possible: without the permissions, on another account, a Trial Reel or Reels-tab-only, today\'s way is used and graph.facebook.com is never called', async () => {
  const other = { details: { instagram: { id: '17849999', username: 'someone_else' } } };
  const cases = {
    'no permission': { account: { scopes: ['pages_read_engagement', 'pages_manage_posts'] } },
    'one permission': { account: { scopes: ['pages_read_engagement', 'pages_manage_posts', 'instagram_basic'] } },
    'another account': { account: other },
    'no linked account': { account: { details: { instagram: null } } },
    'Facebook disconnected': { account: { status: 'expired' } },
    'Trial Reel': { change: (ctx) => ctx.db.run('UPDATE posts SET options_json = ? WHERE id = ?', JSON.stringify({ trial: 'MANUAL' }), ctx.postId) },
    'Reels tab only': { change: (ctx) => { ctx.settings = settingsFor(ctx.db, { publishing: { instagram: { shareToFeed: false } } }); } },
  };
  for (const [name, { account, change }] of Object.entries(cases)) {
    const ctx = await directPost('direct-not-possible', { account });
    change?.(ctx);
    const { result, error } = await publishNow(ctx);
    assert.equal(error, undefined, `${name}: ${error?.message}`);
    assert.equal(result.state, 'published', name);
    assert.deepEqual(calledOn('fb'), [], name);
    assert.equal(ctx.tunnel.opened, 1, name);
    assert.equal(named('ig.create').at(-1).body.share_to_feed, name === 'Trial Reel' ? undefined : String(name !== 'Reels tab only'), name);
    assert.equal(sessionOf(ctx).route, undefined, `${name}: the saved progress looks as before`);
  }
});

test('the same account is recognised by its id too, when the stored name is an old one', async () => {
  const ctx = await directPost('direct-same-id', { account: { details: { instagram: { id: '42', username: 'old_name' } } } });
  await publishNow(ctx);
  assert.equal(named('fb.create').length, 1);
});

const REFUSALS = {
  'the container': () => { meta.fb.create = REFUSED; },
  'the container (dead Page token)': () => { meta.fb.create = DEAD; },
  'the upload': () => { meta.uploadAnswer = { http: 400, json: { debug_info: { retriable: false, message: 'unauthorized user request' } } }; },
  'the video (container ERROR)': () => { meta.fb.status = 'ERROR'; },
};
for (const [what, refuse] of Object.entries(REFUSALS)) {
  test(`Meta refuses ${what}: one plain line in the log, then today's way, one Reel`, async () => {
    const ctx = await directPost('direct-refused');
    refuse();
    const { result, error } = await publishNow(ctx);
    assert.equal(error, undefined, error?.message);
    assert.equal(result.state, 'published');
    assert.deepEqual([named('fb.publish').length, named('ig.publish').length], [0, 1]);
    assert.equal(ctx.logs.filter((l) => /Meta did not take the Reel straight from this PC .*usual way/.test(l)).length, 1, ctx.logs.join('\n'));
    assert.equal(sessionOf(ctx).route, undefined, 'the refused try is forgotten');
    assert.equal(postRow(ctx.db, ctx.postId).remote_id, 'ig-media-1');
  });
}

test('NEVER twice: the publish answer is lost but the Reel was made: no second way, the check finds it on the same host', async () => {
  const ctx = await directPost('direct-lost-made');
  meta.fb.publish = { lost: 'made' };
  const { result } = await publishNow(ctx);
  assert.equal(result.reconciling, true);
  assert.equal(sessionOf(ctx).route, 'direct');
  assert.ok(sessionOf(ctx).sendingAt, 'the mark "it may be live"');
  assert.deepEqual(calledOn('ig').filter((n) => /create|publish/.test(n)), []);
  assert.equal(ctx.tunnel.opened, 0);

  const checked = await reconcile(ctx);
  assert.equal(checked.state, 'published');
  assert.equal(postRow(ctx.db, ctx.postId).remote_id, 'ig-media-1', 'the id the Instagram Login token knows');
  assert.equal(publishes(), 1);
  assert.ok(named('fb.status').every((c) => c.token === PAGE_TOKEN));
});

test('NEVER twice: the publish answer is lost and nothing was made: the same container goes on, on the same host', async () => {
  const ctx = await directPost('direct-lost-not-made');
  meta.fb.publish = { lost: 'not made' };
  await publishNow(ctx);
  meta.fb.publish = null;
  assert.equal((await reconcile(ctx)).resumed, true);
  const { result } = await publishNow(ctx);
  assert.equal(result.state, 'published');
  assert.equal(named('fb.create').length, 1, 'no second container');
  assert.deepEqual(new Set(named('fb.publish').map((c) => c.body.creation_id)).size, 1);
  assert.deepEqual(calledOn('ig').filter((n) => /create|publish/.test(n)), []);
});

test('NEVER twice: a failed publish step without a clear no never starts today\'s way', async () => {
  const ctx = await directPost('direct-publish-fails');
  meta.fb.publish = { http: 500, json: { error: { message: 'server error', code: 2 } } };
  await publishNow(ctx);
  assert.deepEqual(calledOn('ig').filter((n) => /create|publish/.test(n)), []);
  assert.equal(ctx.tunnel.opened, 0);
  assert.equal(sessionOf(ctx).route, 'direct');
  assert.ok(sessionOf(ctx).sendingAt, 'only a clear no takes the mark back');
});

test('NEVER twice: a container that fails AFTER the publish request is looked up on the account first', async () => {
  const ctx = await directPost('direct-error-after-send');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'c1', route: 'direct', uploaded: true, createdAt: new Date().toISOString(), sendingAt: new Date().toISOString() }));
  meta.fb.status = 'ERROR';
  const { result } = await publishNow(ctx);
  assert.equal(result.reconciling, true);
  assert.equal(publishes(), 0);
  assert.deepEqual(calledOn('ig').filter((n) => /create/.test(n)), []);
  assert.equal(sessionOf(ctx).containerId, 'c1', 'the saved progress is kept for the check');
});

test('a restart goes on with the saved direct container, on the same host with the same token', async () => {
  const ctx = await directPost('direct-restart');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'c7', route: 'direct', uploaded: true, createdAt: new Date().toISOString() }));
  const { result } = await publishNow(ctx);
  assert.equal(result.state, 'published');
  assert.deepEqual([named('fb.create').length, meta.uploads.length], [0, 0]);
  assert.equal(named('fb.publish')[0].body.creation_id, 'c7');
  assert.equal(named('fb.publish')[0].token, PAGE_TOKEN);
});

test('a restart of today\'s way stays today\'s way, also when the direct way is possible by now', async () => {
  const ctx = await directPost('direct-old-session');
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'c8', uploaded: true, createdAt: new Date().toISOString() }));
  await publishNow(ctx);
  assert.deepEqual(calledOn('fb'), []);
  assert.equal(named('ig.publish')[0].body.creation_id, 'c8');
});

test('Facebook was disconnected meanwhile: an unsent direct container is dropped, one that may be live is not', async () => {
  const unsent = { containerId: 'c9', route: 'direct', uploaded: true, createdAt: new Date().toISOString() };
  const first = await directPost('direct-gone', { account: { status: 'disconnected' } });
  saveRaw(first.db, first.postId, JSON.stringify(unsent));
  assert.equal((await publishNow(first)).result.state, 'published');
  assert.deepEqual([named('ig.publish').length, named('fb.publish').length], [1, 0]);

  const second = await directPost('direct-gone-sent', { account: { status: 'disconnected' } });
  saveRaw(second.db, second.postId, JSON.stringify({ ...unsent, sendingAt: new Date().toISOString() }));
  assert.equal((await publishNow(second)).result.reconciling, true);
  assert.equal(publishes(), 0);
  const checked = await reconcile(second);
  assert.equal(checked.needsManualCheck, true, 'not found, and nobody can ask the container: he looks');
  assert.equal(publishes(), 0);
});

test('Facebook was disconnected after the Reel went out: the check finds it with the Instagram token', async () => {
  const ctx = await directPost('direct-gone-found', { account: { status: 'disconnected' } });
  saveRaw(ctx.db, ctx.postId, JSON.stringify({ containerId: 'c9', route: 'direct', uploaded: true, createdAt: new Date().toISOString(), sendingAt: new Date().toISOString() }));
  meta.ig.recent = [{ id: 'ig-media-1', caption: meta.caption, permalink: 'https://www.instagram.com/reel/DIRECT1/', timestamp: new Date().toISOString() }];
  await publishNow(ctx);
  assert.equal((await reconcile(ctx)).state, 'published');
  assert.equal(postRow(ctx.db, ctx.postId).remote_id, 'ig-media-1');
});

test('NEVER twice: the app stopped right after the Reel went out: a new run, or the check, only records it', async () => {
  const live = { containerId: 'c4', route: 'direct', uploaded: true, createdAt: new Date().toISOString(), sendingAt: new Date().toISOString(), mediaId: 'fb-media-1' };
  const again = await directPost('direct-stopped-run');
  saveRaw(again.db, again.postId, JSON.stringify(live));
  assert.equal((await publishNow(again)).result.state, 'published');
  assert.deepEqual([publishes(), named('fb.create').length, meta.uploads.length, again.tunnel.opened], [0, 0, 0, 0]);
  assert.equal(postRow(again.db, again.postId).remote_id, 'ig-media-1');

  const checked = await directPost('direct-stopped-check');
  saveRaw(checked.db, checked.postId, JSON.stringify(live));
  checked.db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", checked.postId);
  assert.equal((await reconcile(checked)).state, 'published');
  assert.equal(postRow(checked.db, checked.postId).remote_id, 'ig-media-1');
  assert.equal(publishes(), 0);
});

test('an earlier direct upload is asked about on its own host before a changed cover is sent', async () => {
  const ctx = await directPost('direct-earlier');
  meta.fb.published = true;
  const verdict = await checkEarlierUpload({ platform: 'instagram', db: ctx.db, secrets, settings: ctx.settings, earlier: { containerId: 'c3', route: 'direct' }, caption: meta.caption, lookup: { sinceIso: new Date(0).toISOString() } });
  assert.deepEqual(verdict, { found: { remoteId: 'ig-media-1', url: 'https://www.instagram.com/reel/DIRECT1/' } });
  assert.equal(named('fb.status').length, 1);
  assert.equal(named('ig.status').length, 0);
});

test('an earlier direct upload whose Page is gone: never sent means not published; sent means he looks', async () => {
  const ctx = await directPost('direct-earlier-gone', { account: { status: 'disconnected' } });
  const ask = (earlier) => checkEarlierUpload({ platform: 'instagram', db: ctx.db, secrets, settings: ctx.settings, earlier: { containerId: 'c3', route: 'direct', ...earlier }, caption: meta.caption, lookup: {} });
  assert.deepEqual(await ask({}), { notPublished: true });
  assert.match((await ask({ sendingAt: new Date().toISOString() })).unsure, /not connected any more/);
  assert.match((await ask({ mediaId: 'm1' })).unsure, /not connected any more/);
});

/** The upload alone, with a file big enough to be cut in the middle. */
async function sendBigFile(name, state = {}) {
  const file = path.join(paths.tmp, `${name}.mp4`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(3_000_000, 7));
  const saved = [];
  const run = instagramPublish({ token: PAGE_TOKEN, userId: IG_ID, version: 'v26.0', api: { graph: process.env.ASM_TEST_FB_GRAPH, route: 'direct' }, filePath: file, settings: { publishing: { instagram: { shareToFeed: true, thumbOffsetMs: 0 } } }, meta: { caption: 'c', isAiGenerated: false }, state, onState: async (s) => saved.push(s) });
  return { run, saved };
}

test('a dropped connection: the upload goes on from the bytes that arrived, never from 0', async () => {
  resetMeta();
  meta.dropAfter = 1_000_000;
  const { run } = await sendBigFile('drop');
  await run;
  assert.equal(meta.uploads.length, 2);
  assert.ok(meta.uploads[1].offset >= 1_000_000, `went on at ${meta.uploads[1].offset}`);
  assert.equal(meta.uploads[1].offset + meta.uploads[1].bytes, 3_000_000);
  assert.equal(meta.uploads[1].size, 3_000_000);
});

test('an upload saved half-way by an earlier run goes on by offset; one that arrived whole is not sent again', async () => {
  resetMeta();
  meta.received = 1_200_000;
  await (await sendBigFile('later', { containerId: 'c5', route: 'direct', uploadUri: `${process.env.ASM_TEST_IG_RUPLOAD}/v26.0/c5` })).run;
  assert.deepEqual(meta.uploads.map((u) => u.offset), [1_200_000]);
  for (const [phase, sent] of [['complete', []], ['in_progress', [0]]]) {
    resetMeta();
    Object.assign(meta, { received: 3_000_000, phase });
    await (await sendBigFile('whole', { containerId: 'c6', route: 'direct', uploadUri: `${process.env.ASM_TEST_IG_RUPLOAD}/v26.0/c6` })).run;
    assert.deepEqual(meta.uploads.map((u) => u.offset), sent, `all bytes counted, upload ${phase}: only Meta's "complete" means it is done`);
  }
});

test('Meta does not say how much arrived: the upload starts again at 0', async () => {
  resetMeta();
  meta.dropAfter = 1_000_000;
  meta.transferred = null;
  await (await sendBigFile('unknown')).run;
  assert.deepEqual(meta.uploads.map((u) => u.offset), [0, 0]);
});

test('a line that keeps dropping gives up after a few tries with the outcome open, and the container kept', async () => {
  const ctx = await directPost('direct-drops');
  meta.dropAfter = 1;
  const stop = setInterval(() => { meta.dropAfter = 1; }, 1);
  const { result } = await publishNow(ctx).finally(() => clearInterval(stop));
  assert.equal(result.reconciling, true, JSON.stringify(result));
  assert.equal(sessionOf(ctx).route, 'direct');
  assert.equal(ctx.tunnel.opened, 0);
  assert.equal(jobsOf(ctx.db, 'publish.reconcile', ctx.postId).length, 1);
  meta.dropAfter = null;
  meta.fb.status = 'IN_PROGRESS';
  assert.equal((await reconcile(ctx)).resumed, true);
});
