// 2 Jan: a repaired film carried the YouTube title of the film it replaces. The repeat guard (youtube-duplicate.js) stopped it, rightly, but
// nothing led on: "Try again" was stopped again each time. He can now say "send it as a new video", and hears about it before he plans it.
// Made-up videos; YouTube is a stand-in for fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, contentDetail, createContentItem, getVersion } from '../src/content/store.js';
import { newId } from '../src/core/util.js';
import { claimNext } from '../src/jobs/queue.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { publishPost, retryPost, schedulePublishing } from '../src/publishing/publisher.js';
import { repeatLine, repeatToSay, youtubeDuplicate, youtubeRepeats } from '../src/publishing/youtube-duplicate.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { registerGrowth } from '../src/web/api-growth.js';

const OLD = 'https://www.youtube.com/shorts/OLDvideo001';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** One approved video, and the YouTube title it would go out with. */
async function world(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram'], timezone: 'Asia/Kolkata', youtube: { uploadEarlyWithPublishAt: false } } });
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.upload], account_id: 'UC_test', account_name: 'Test' });
  saveAccount(db, 'instagram', { status: 'connected', scopes: [] });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const { id: versionId } = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, versionId);
  await approve(db, item.id, { reviewer: 'owner', versionId, acknowledged: ['disclosure.ai'] });
  return { db, settings, item, versionId, title: getVersion(db, versionId).package.platforms.youtube.title, sha: db.get('SELECT video_sha256 FROM renders WHERE version_id = ?', versionId).video_sha256 };
}

/** Another video of his that is on YouTube already. */
function earlier(db, { title, sha = null, at = new Date(Date.now() - DAY).toISOString(), url = OLD }) {
  const [contentId, versionId, postId] = [newId('cnt'), newId('ver'), newId('post')];
  db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES (?, 'old', 'published', ?, ?)", contentId, at, at);
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)', versionId, contentId, JSON.stringify({ platforms: { youtube: { title } } }), newId('h'), 'test', at);
  if (sha) db.run("INSERT INTO renders (id, content_id, version_id, status, video_sha256, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?)", newId('rnd'), contentId, versionId, sha, at);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_url, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', ?, 'apr_x', 'published', 'api', ?, ?, ?, ?)", postId, contentId, versionId, url, at, at, at);
  return postId;
}

/** YouTube as the publisher sees it -> the titles that were sent there. net.down: there is no connection. */
function fakeYoutube(t, net = {}) {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    if (net.down) throw new TypeError('fetch failed');
    const call = `${init.method ?? 'GET'} ${url}`;
    if (call.startsWith('POST') && call.includes('/upload/youtube/v3/videos')) {
      sent.push(JSON.parse(String(init.body)).snippet.title);
      return new Response('', { status: 200, headers: { location: 'http://yt-upload.example/one' } });
    }
    if (call.startsWith('PUT http://yt-upload.example/')) return Response.json({ id: 'NEWvideo001' });
    if (call.includes('/youtube/v3/videos')) return Response.json({ items: [{ id: 'NEWvideo001', status: { privacyStatus: 'public', uploadStatus: 'processed' }, processingDetails: { processingStatus: 'succeeded' } }] });
    throw new Error(`Unexpected request in a test: ${call}`);
  });
  return sent;
}

const secrets = { has: () => false, get: async () => null, setJson: async () => {}, getJson: async (k) => (k === 'youtube_tokens' ? { refresh_token: 'r', access_token: 'a', expires_at: Date.now() + 60 * MIN } : null) };
const row = (db, id) => db.get('SELECT * FROM posts WHERE id = ?', id);

/** The next waiting publish job, run as the worker runs it. */
async function run({ db, settings }, postId) {
  const job = claimNext(db, 'test-worker', MIN, new Date(Date.now() + DAY));
  assert.equal(job?.type, 'publish.post');
  await publishPost({ db, secrets, settings, postId, job }).catch(() => {}); // what went wrong stands on the post
  db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
  return row(db, postId);
}

test('what is the same is named, the newest upload first, and the ones he let pass are left out', async () => {
  const { db } = await world('yt-again-names');
  const a = earlier(db, { title: 'One title', at: new Date(Date.now() - 5 * DAY).toISOString(), url: 'https://www.youtube.com/shorts/five0000000' });
  const b = earlier(db, { title: ' one  TITLE', sha: 'b'.repeat(64) });
  const mine = { title: 'One title', sha256: 'c'.repeat(64) };
  assert.deepEqual(youtubeRepeats(db, mine).map((r) => [r.postId, r.same]), [[b, 'title'], [a, 'title']]);
  assert.deepEqual(youtubeRepeats(db, { title: 'Another', sha256: 'b'.repeat(64) }).map((r) => r.same), ['file']);
  assert.equal(youtubeDuplicate(db, { ...mine, allowed: [b] }).postId, a);
  assert.equal(youtubeDuplicate(db, { ...mine, allowed: [a, b] }), null);
});

test('the refusal names the day of his own clock', () => {
  const late = { same: 'file', url: OLD, publishedAt: '2026-12-31T19:30:00.000Z' }; // 1 am on 1 Jan in India
  assert.equal(repeatLine(late, 'Asia/Kolkata'), `This video file is already on YouTube (${OLD} on 2027-01-01)`);
  assert.equal(repeatLine({ ...late, same: 'title', url: null }, 'UTC'), 'A video with this YouTube title is already on YouTube (published on 2026-12-31)');
});

test('planning it: the repeat is said at the press, nothing is scheduled anywhere, and his yes lets it go', async () => {
  const w = await world('yt-again-plan');
  const old = earlier(w.db, { title: w.title });
  const plan = (options, mode = 'publish') => schedulePublishing(w.db, w.settings, w.item.id, { platforms: ['instagram', 'youtube'], at: new Date(Date.now() + DAY).toISOString(), options, mode });
  const count = () => w.db.get('SELECT COUNT(*) AS n FROM posts WHERE content_id = ?', w.item.id).n;
  assert.throws(() => plan({}), (e) => e.status === 409 && e.code === 'youtube_repeat' && e.message.startsWith(`A video with this YouTube title is already on YouTube (${OLD} on `) && /^Nothing was scheduled\./.test(e.hint));
  assert.equal(count(), 0, 'Instagram was not scheduled on its own');
  const ids = plan({ instagram: { trial: 'MANUAL' }, youtube: { repeatOk: true } });
  const [ig, yt] = ids.map((id) => row(w.db, id));
  assert.deepEqual([JSON.parse(ig.options_json), JSON.parse(yt.options_json)], [{ trial: 'MANUAL' }, { repeatOf: [old] }], 'each platform keeps its own answer');
});

test('the same file under another title is a repeat too, said at the press in its own words', async () => {
  const w = await world('yt-again-file');
  earlier(w.db, { title: 'Something else', sha: w.sha });
  assert.throws(() => schedulePublishing(w.db, w.settings, w.item.id, { platforms: ['youtube'] }), (e) => e.code === 'youtube_repeat' && e.message.startsWith('This video file is already on YouTube ('));
  assert.equal(repeatToSay(w.db, contentDetail(w.db, w.item.id)).same, 'file');
});

test('the automatic rules ask nobody: they plan it as before, and the upload stops at the guard', async (t) => {
  const w = await world('yt-again-auto');
  earlier(w.db, { title: w.title });
  const sent = fakeYoutube(t);
  const [id] = schedulePublishing(w.db, { ...w.settings, publishing: { ...w.settings.publishing, mode: 'auto', auto: { ...w.settings.publishing.auto, enabled: true, maxPerDay: 5 } } }, w.item.id, { platforms: ['youtube'], mode: 'auto', actor: 'auto-rules' });
  w.db.run("UPDATE posts SET mode = 'publish' WHERE id = ?", id);
  assert.match((await run(w, id)).last_error, /already on YouTube/);
  assert.deepEqual(sent, []);
});

test('no repeat: nothing is asked, and a yes that was not needed leaves no mark', async () => {
  const w = await world('yt-again-none');
  earlier(w.db, { title: 'Something else' });
  const [id] = schedulePublishing(w.db, w.settings, w.item.id, { platforms: ['youtube'], options: { youtube: { repeatOk: true } } });
  assert.equal(row(w.db, id).options_json, null);
});

/** A post that was planned before the other video went out, so only the upload itself finds the repeat. */
async function stopped(name, t, net) {
  const w = await world(name);
  const [id] = schedulePublishing(w.db, w.settings, w.item.id, { platforms: ['youtube'] });
  const old = earlier(w.db, { title: w.title });
  const sent = fakeYoutube(t, net);
  return { ...w, id, old, sent, post: await run(w, id) };
}

test('"Send it as a new video": Try again as it is stays stopped; his yes uploads it once, as he approved it', async (t) => {
  const w = await stopped('yt-again-send', t);
  assert.equal(w.post.state, 'failed');
  assert.match(w.post.last_error, /^A video with this YouTube title is already on YouTube \(https:\/\/www\.youtube\.com\/shorts\/OLDvideo001 on \d{4}-\d\d-\d\d\)$/);
  assert.match(w.post.recovery_hint, /^Nothing was uploaded\./);
  retryPost(w.db, w.id, { settings: w.settings });
  assert.equal((await run(w, w.id)).state, 'failed');
  assert.deepEqual(w.sent, [], 'nothing reached YouTube so far');

  retryPost(w.db, w.id, { settings: w.settings, actor: 'owner', repeatOk: true });
  const after = await run(w, w.id);
  assert.deepEqual([after.state, after.remote_id, after.last_error], ['published', 'NEWvideo001', null]);
  assert.deepEqual(w.sent, [w.title]);
  assert.deepEqual(JSON.parse(after.options_json), { repeatOf: [w.old] });
  const noted = w.db.all("SELECT details_json FROM audit_log WHERE action = 'post.retry' AND target = ? ORDER BY id", w.id).map((a) => JSON.parse(a.details_json).repeatOf ?? null);
  assert.deepEqual(noted, [null, [w.old]], 'the log says which press was the yes, and to what');
});

test('his yes stays with the post: after a lost connection he is not asked again, and nothing stops it', async (t) => {
  const net = {};
  const w = await stopped('yt-again-stays', t, net);
  const lost = async () => {
    net.down = true;
    assert.match((await run(w, w.id)).last_error, /^Network error/, 'it got past the guard');
    net.down = false;
    w.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", w.id); // the app's own later tries ended the same way
  };
  assert.deepEqual(repeatToSay(w.db, contentDetail(w.db, w.item.id)), { same: 'title', at: row(w.db, w.old).published_at }, 'before his yes');
  retryPost(w.db, w.id, { settings: w.settings, repeatOk: true });
  await lost();
  assert.equal(repeatToSay(w.db, contentDetail(w.db, w.item.id)), null);
  assert.deepEqual(schedulePublishing(w.db, w.settings, w.item.id, { platforms: ['youtube'] }), [w.id], 'planned again from the same screen');
  assert.deepEqual(JSON.parse(row(w.db, w.id).options_json), { repeatOf: [w.old] });
  await lost();
  retryPost(w.db, w.id, { settings: w.settings });
  assert.equal((await run(w, w.id)).state, 'published');
  assert.deepEqual(w.sent, [w.title]);
});

test('his yes is about the uploads that were there when he gave it, not about a later one', async (t) => {
  const w = await stopped('yt-again-later', t);
  retryPost(w.db, w.id, { settings: w.settings, repeatOk: true });
  earlier(w.db, { title: w.title, at: new Date(Date.now() - MIN).toISOString(), url: 'https://www.youtube.com/shorts/later000000' });
  assert.equal(repeatToSay(w.db, { ...contentDetail(w.db, w.item.id), posts: [{ ...row(w.db, w.id), state: 'failed' }] })?.same, 'title', 'the Post screen asks about that one');
  const after = await run(w, w.id);
  assert.equal(after.state, 'failed');
  assert.match(after.last_error, /shorts\/later000000/);
  assert.deepEqual(w.sent, []);
});

test('a yes changes nothing for the other platforms', async (t) => {
  const w = await world('yt-again-other');
  fakeYoutube(t);
  const [id] = schedulePublishing(w.db, w.settings, w.item.id, { platforms: ['instagram'], options: { instagram: { trial: 'MANUAL' } } });
  w.db.run("UPDATE posts SET state = 'failed' WHERE id = ?", id);
  retryPost(w.db, id, { settings: w.settings, repeatOk: true });
  assert.deepEqual(JSON.parse(row(w.db, id).options_json), { trial: 'MANUAL' });
});

test('the Post screen hears about it with the video: only while YouTube can still get it', async () => {
  const w = await world('yt-again-say');
  const at = new Date(Date.now() - DAY).toISOString();
  earlier(w.db, { title: w.title, at });
  const detail = (over = {}) => ({ item: { targetPlatforms: ['youtube'] }, version: getVersion(w.db, w.versionId), render: { video_sha256: w.sha }, posts: [], ...over });
  assert.deepEqual(repeatToSay(w.db, detail()), { same: 'title', at });
  assert.equal(repeatToSay(w.db, detail({ version: null })), null);
  assert.equal(repeatToSay(w.db, detail({ item: { targetPlatforms: ['instagram'] } })), null);
  for (const state of ['published', 'uploaded_private', 'scheduled', 'uploading']) assert.equal(repeatToSay(w.db, detail({ posts: [{ platform: 'youtube', state }] })), null, state);
  for (const state of ['failed', 'missed', 'cancelled']) assert.notEqual(repeatToSay(w.db, detail({ posts: [{ platform: 'youtube', state }] })), null, state);
});

test('the routes: only an explicit true is a yes', async () => {
  const w = await world('yt-again-routes');
  const routes = {};
  const router = Object.fromEntries(['get', 'post', 'put', 'del'].map((m) => [m, (p, h) => { routes[`${m} ${p}`] = h; }]));
  registerGrowth(router, { db: w.db, secrets, getSettings: () => w.settings });
  const call = async (name, params, body) => {
    let out = null;
    await routes[name](Readable.from(body === null ? [] : [Buffer.from(JSON.stringify(body))]), { writeHead() {}, end(b) { out = JSON.parse(b); } }, params);
    return out.data;
  };
  const old = earlier(w.db, { title: w.title });
  const publish = (more) => call('post /api/content/:id/publish', { id: w.item.id }, { platforms: ['youtube'], ...more });
  for (const no of [{}, { youtubeRepeatOk: 'yes' }, { youtubeRepeatOk: 1 }]) await assert.rejects(publish(no), (e) => e.status === 409);
  const { postIds: [id] } = await publish({ youtubeRepeatOk: true });
  assert.deepEqual(JSON.parse(row(w.db, id).options_json), { repeatOf: [old] });

  const retry = async (body) => {
    w.db.run("UPDATE posts SET state = 'failed', options_json = NULL WHERE id = ?", id);
    await call('post /api/posts/:id/retry', { id }, body);
    return JSON.parse(row(w.db, id).options_json);
  };
  assert.equal(await retry(null), null, 'the older screens send no body');
  assert.equal(await retry({ youtubeRepeatOk: 'true' }), null);
  assert.deepEqual(await retry({ youtubeRepeatOk: true }), { repeatOf: [old] });
});
