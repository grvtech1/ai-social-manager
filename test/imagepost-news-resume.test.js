// A carousel that Instagram already prepared, but that never went out (a pause, a limit, a lost answer), is picked up again
// by the next Publish. A news post is then checked against its sources once more, at the last moment before it is sent.
// Instagram is a fake in place of fetch: nothing here reaches the internet. `sent` counts media_publish, the one request
// that makes a post public.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addApprovedPost } from './fb-post-helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { updateOps } from '../src/core/settings.js';
import { publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { approveImagePost, getImagePost, markPosted, setIgState, updateCaption } from '../src/imageposts/store.js';

const SAVED = Object.freeze({ items: ['i1', 'i2', 'i3', 'i4'], carouselId: 'car_old', createdAt: '2026-12-01T10:00:00.000Z', sendingAt: null });
const same = async () => ({ ok: [{ id: 'ev_1' }], removed: [], changed: [], unverifiable: [] });
const changed = async () => ({ ok: [], removed: [], changed: [{ id: 'ev_1' }], unverifiable: [] });
const unreadable = async () => ({ ok: [], removed: [], changed: [], unverifiable: [{ id: 'ev_1', reason: 'fetch failed' }] });

/** graph.instagram.com in place of fetch. `status`: what it says of a container; `recent`: the profile's newest posts. */
function fakeInstagram(t, { status = 'FINISHED', recent = [], onPublish = null } = {}) {
  const ig = { status, recent, onPublish, made: 0, sent: [] };
  const json = (body, code = 200) => new Response(JSON.stringify(body), { status: code });
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { host, pathname } = new URL(url);
    if (host !== 'graph.instagram.com') throw new Error(`test: no network (${host})`);
    if (options.method === 'POST' && pathname.endsWith('/media_publish')) {
      ig.sent.push(options.body.get('creation_id'));
      return ig.onPublish ? ig.onPublish() : json({ id: 'media1' });
    }
    if (options.method === 'POST') return json({ id: options.body.get('media_type') === 'CAROUSEL' ? `car_new${ig.made += 1}` : 'item' });
    if (pathname.endsWith('/content_publishing_limit')) return json({ data: [] });
    if (pathname.endsWith('/media')) return json({ data: ig.recent });
    if (pathname.endsWith('/media1')) return json({ id: 'media1', permalink: 'https://www.instagram.com/p/TEST1/' });
    if (typeof ig.status === 'number') return json({ error: { message: 'Something went wrong', code: 2 } }, ig.status);
    return json({ status_code: ig.status });
  });
  return ig;
}

/** An approved news post whose carousel Instagram has prepared and, as far as the app knows, not published. */
async function preparedNews(t, name, { state = SAVED, kind = 'news', ...fake } = {}) {
  const db = freshDb(name);
  t.after(() => db.close());
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'test', scopes: ['instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const post = await addApprovedPost(db);
  const sources = [{ id: 's1', url: 'https://example.com/a', publisher: 'Example', title: 'A page', evidenceId: 'ev_1' }];
  db.run('UPDATE image_posts SET kind = ?, spec_json = ? WHERE id = ?', kind, JSON.stringify({ ...post.spec, kind, sources }), post.id);
  if (state) setIgState(db, post.id, state);
  const ig = fakeInstagram(t, fake);
  const checks = [];
  const publish = (recheck, more = {}) => publishImagePostInstagram({
    db, settings, postId: post.id, secrets: { has: () => false, get: async () => null }, origin: 'https://laptop.example.net', wait: async () => {},
    getToken: async () => ({ access_token: 'tok', user_id: '17840000' }),
    recheck: async (...args) => { checks.push(getImagePost(db, post.id).state); return recheck(...args); }, ...more,
  });
  return { db, id: post.id, ig, checks, publish, get: () => getImagePost(db, post.id) };
}

test('a source changed since the carousel was prepared: nothing is sent, the post goes back to review and can be edited', async (t) => {
  const w = await preparedNews(t, 'news-resume-changed');
  await assert.rejects(w.publish(changed), /^AppError: Held: 1 source page\(s\) changed\. Nothing was sent\./);
  assert.deepEqual(w.ig.sent, []);
  const held = w.get();
  assert.equal(held.state, 'review');
  assert.equal(held.approvedHash, null);
  assert.match(held.lastError, /^Held: 1 source page\(s\) changed\. Nothing was sent\. /);
  assert.equal(held.igState?.carouselId, undefined, 'the prepared carousel is set aside');
  const kept = w.db.get("SELECT details_json FROM audit_log WHERE action = 'imagepost.carousel_set_aside' AND target = ?", w.id);
  assert.equal(JSON.parse(kept.details_json).carouselId, 'car_old', 'and stays in the record');
  assert.equal(updateCaption(w.db, w.id, { caption: 'Naye facts ke saath likha hua caption. Aap kya sochte ho?', hashtags: ['#AI'] }).state, 'review');
});

test('a source that cannot be read: nothing is sent, the post goes back to review and can be edited', async (t) => {
  const w = await preparedNews(t, 'news-resume-unreadable');
  await assert.rejects(w.publish(unreadable), /Held: 1 source\(s\) could not be checked\. Nothing was sent\./);
  assert.deepEqual(w.ig.sent, []);
  assert.equal(w.checks.length, 3, 'a page that did not answer is asked again before the post is held');
  assert.equal(w.get().state, 'review');
  assert.equal(w.get().igState?.carouselId, undefined);
});

test('sources unchanged and Instagram says it is not published: the prepared carousel goes out once', async (t) => {
  const w = await preparedNews(t, 'news-resume-same');
  const res = await w.publish(same);
  assert.equal(res.url, 'https://www.instagram.com/p/TEST1/');
  assert.deepEqual(w.ig.sent, ['car_old']);
  assert.equal(w.ig.made, 0, 'no second carousel is made');
  assert.equal(w.get().state, 'published');
  assert.equal((await w.publish(same)).already, true);
  assert.equal(w.ig.sent.length, 1);
});

test('already live: only the link is saved; no source is read and nothing is sent', async (t) => {
  const w = await preparedNews(t, 'news-resume-live', { status: 'PUBLISHED' });
  const { spec } = w.get();
  w.ig.recent = [{ id: 'media1', caption: `${spec.caption}\n\n${spec.hashtags.join(' ')}`, permalink: 'https://www.instagram.com/p/TEST1/', timestamp: '2026-12-01T10:05:00+0000' }];
  const res = await w.publish(changed);
  assert.equal(res.url, 'https://www.instagram.com/p/TEST1/');
  assert.deepEqual(w.ig.sent, []);
  assert.deepEqual(w.checks, []);
  assert.equal(w.get().state, 'published');
});

test('Instagram says published but the post is not found: nothing is sent, the carousel stays and he is asked to look', async (t) => {
  const w = await preparedNews(t, 'news-resume-unknown', { status: 'PUBLISHED' });
  await assert.rejects(w.publish(changed), /already published, but the post was not found yet/);
  assert.deepEqual(w.ig.sent, []);
  assert.equal(w.get().state, 'publishing');
  assert.equal(w.get().igState.carouselId, 'car_old');
  assert.throws(() => updateCaption(w.db, w.id, { caption: 'Yeh caption abhi nahi badal sakta hai', hashtags: [] }), /publishing has started/);
});

test('Instagram does not say what happened to the carousel: nothing is sent and it is not set aside', async (t) => {
  const w = await preparedNews(t, 'news-resume-no-status', { status: 500 });
  await assert.rejects(w.publish(changed), /container status/);
  assert.deepEqual(w.ig.sent, []);
  assert.equal(w.get().igState.carouselId, 'car_old');
});

test('publishing is paused while the sources are read: nothing is sent, the approval and the carousel stay', async (t) => {
  const w = await preparedNews(t, 'news-resume-paused');
  await assert.rejects(w.publish(async () => { updateOps(w.db, { emergencyStop: true }, 'test'); return same(); }), /Publishing was stopped/);
  assert.deepEqual(w.ig.sent, []);
  assert.equal(w.get().state, 'approved');
  assert.equal(w.get().igState.carouselId, 'car_old');
  updateOps(w.db, { emergencyStop: false }, 'test');
  await w.publish(same);
  assert.deepEqual(w.ig.sent, ['car_old'], 'after the stop is released it goes out once');
});

test('two tabs press Publish: one post in all', async (t) => {
  const w = await preparedNews(t, 'news-resume-two-tabs');
  const results = await Promise.allSettled([w.publish(same), w.publish(same)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.deepEqual(w.ig.sent, ['car_old']);
});

test('he marks it as posted, or the approval changes, while the sources are read: nothing is sent', async (t) => {
  const w = await preparedNews(t, 'news-resume-marked');
  await assert.rejects(w.publish(async () => { markPosted(w.db, w.id, { platform: 'instagram', url: null }); return same(); }), /^AppError: Not sent to Instagram: the post changed while it was being published/);
  assert.deepEqual(w.ig.sent, []);
  assert.equal(w.get().state, 'published');
  t.mock.restoreAll();
  const other = await preparedNews(t, 'news-resume-new-approval');
  await assert.rejects(other.publish(async () => { other.db.run("UPDATE image_posts SET approved_hash = 'another' WHERE id = ?", other.id); return same(); }), /^AppError: Not sent to Instagram: the post changed while it was being published/);
  assert.deepEqual(other.ig.sent, []);
});

test('a held post never goes out through another Publish; edited and approved again it gets a new carousel, sent once', async (t) => {
  const w = await preparedNews(t, 'news-resume-again');
  await assert.rejects(w.publish(changed), /Held:/);
  await assert.rejects(w.publish(same), /not approved \(review\)/);
  assert.deepEqual(w.ig.sent, []);
  updateCaption(w.db, w.id, { caption: 'Naye facts ke saath likha hua caption. Aap kya sochte ho?', hashtags: ['#AI'] });
  await approveImagePost(w.db, w.id);
  await w.publish(same);
  assert.deepEqual(w.ig.sent, ['car_new1'], 'the old carousel is never sent');
  assert.equal(w.get().state, 'published');
});

test('already live on Facebook: nothing goes to Instagram, the Facebook post stays as it is', async (t) => {
  const w = await preparedNews(t, 'news-resume-fb');
  markPosted(w.db, w.id, { platform: 'facebook', url: 'https://www.facebook.com/1/posts/2' });
  await assert.rejects(w.publish(changed), /^AppError: Not sent to Instagram: 1 source page\(s\) changed since it was approved/);
  assert.deepEqual(w.ig.sent, []);
  const after = w.get();
  assert.equal(after.state, 'published');
  assert.ok(after.fbPostedAt);
  assert.equal(after.igState.carouselId, 'car_old');
  assert.match(after.lastError, /^Not sent to Instagram: 1 source page/);
});

test('an earlier try may have reached Instagram: the carousel is not set aside and he is asked to look at his profile', async (t) => {
  const lost = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); };
  const odd = () => new Response('<html>Bad gateway</html>', { status: 502 });
  for (const [name, onPublish] of [['lost', lost], ['odd', odd]]) {
    const w = await preparedNews(t, `news-resume-${name}`, { onPublish });
    await assert.rejects(w.publish(same));
    assert.equal(w.ig.sent.length, 1);
    await assert.rejects(w.publish(changed), /earlier try may have posted it/);
    assert.equal(w.ig.sent.length, 1, 'nothing more is sent');
    assert.equal(w.get().igState.carouselId, 'car_old');
    assert.match(w.get().lastError, /Check your Instagram/);
    assert.equal(markPosted(w.db, w.id, { platform: 'instagram', url: null }).state, 'published', 'he can still mark it as posted');
    t.mock.restoreAll();
  }
  // Prepared by an older version of the app, which kept no mark, and stopped in the middle: the post still says "publishing".
  const { sendingAt: _none, ...older } = SAVED;
  const w = await preparedNews(t, 'news-resume-interrupted', { state: older });
  w.db.run("UPDATE image_posts SET state = 'publishing' WHERE id = ?", w.id);
  for (let press = 1; press <= 2; press += 1) {              // the doubt outlives the first refusal
    await assert.rejects(w.publish(changed), /earlier try may have posted it/);
    assert.deepEqual(w.ig.sent, []);
    assert.equal(w.get().igState.carouselId, 'car_old');
  }
});

test('a clear refusal by Instagram is no doubt: a changed source then frees the post for an edit', async (t) => {
  const refused = () => new Response(JSON.stringify({ error: { message: 'Application request limit reached', code: 4 } }), { status: 403 });
  const w = await preparedNews(t, 'news-resume-refused', { onPublish: refused });
  await assert.rejects(w.publish(same), /asked to wait/);
  await assert.rejects(w.publish(changed), /Held:/);
  assert.equal(w.get().state, 'review');
  assert.equal(w.get().igState?.carouselId, undefined);
});

test('a post that is not news goes on without reading any source', async (t) => {
  const w = await preparedNews(t, 'news-resume-work', { kind: 'work' });
  await w.publish(changed);
  assert.deepEqual(w.ig.sent, ['car_old']);
  assert.deepEqual(w.checks, []);
});

test('a first send: the sources are read before any picture goes up, and once more before the carousel goes out', async (t) => {
  const w = await preparedNews(t, 'news-first-send', { state: null });
  await w.publish(same);
  assert.deepEqual(w.checks, ['approved', 'publishing']);
  assert.deepEqual(w.ig.sent, ['car_new1']);
});
