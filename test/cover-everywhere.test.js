// His chosen cover goes everywhere by itself (17 Oct: "manual dalne ki jarurat na ho, thumbnail select kare to wo video
// esehi post ho"). Facebook: right after the Reel is published his chosen cover goes on it (POST /{video}/thumbnails, the
// file itself, is_preferred), once; a refusal is a note, never a failed post. A video already out gets the chosen cover
// from Publishing → Posts → "Apply cover" (YouTube thumbnail, Facebook Reel cover; Instagram has no way to change a
// Reel's cover after posting). Facebook and YouTube are SIMULATED (fetch is mocked): these tests never leave this PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { MissingRequirementError } from '../src/core/errors.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPostCover, facebookCoverStep, postCoverInfo, publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { facebookScopes, facebookSetReelCover } from '../src/publishing/facebook.js';
import { setFacebookSwitch } from '../src/publishing/facebook-switch.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { chooseCover, clearCover } from '../src/media/cover-choice.js';
import { svgToPng } from '../src/media/slides.js';
import { updateOps } from '../src/core/settings.js';
import { registerGrowth } from '../src/web/api-growth.js';

const RUN = '20261017T082304Z';
const PAGE = { page_token: 'EAApage', page_id: '111', page_name: 'AI PopUp' };
const YT = { refresh_token: 'fake-refresh', access_token: 'fake-access', expires_at: Date.now() + 3600_000 };
const secrets = { has: () => false, get: async () => null, getJson: async (k) => ({ facebook_tokens: PAGE, youtube_tokens: YT })[k] ?? null };
const FB_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content', 'pages_manage_posts', 'pages_manage_engagement', 'read_insights'];
const YT_SCOPES = ['https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.upload'];
const FB_COVER = '/v26.0/9001/thumbnails';
const YT_THUMB = '/upload/youtube/v3/thumbnails/set';

fs.mkdirSync(paths.media, { recursive: true });

/** Facebook and YouTube as the app's fetch sees them: every call is kept, nothing leaves this PC. */
function fakePlatforms(t) {
  const fake = { calls: [], coverStatus: 200 };
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const u = new URL(String(url));
    const method = options.method ?? 'GET';
    if (typeof options.body?.destroy === 'function') options.body.destroy(); // the Reel's file stream is not read here
    fake.calls.push({ path: u.pathname, query: u.searchParams, method, headers: options.headers ?? {}, body: options.body });
    if (u.pathname === '/v26.0/111/video_reels') return Response.json(options.body?.get?.('upload_phase') === 'start' ? { video_id: '9001' } : { success: true });
    if (u.pathname === '/video-upload/v26.0/9001') return Response.json({ success: true });
    if (u.pathname === '/v26.0/9001' && method === 'GET') return Response.json({ status: { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } }, permalink_url: '/reel/9001/' });
    if (u.pathname === FB_COVER) return fake.coverStatus === 200 ? Response.json({ success: true }) : Response.json({ error: { code: 200, message: '(#200) Permission error' } }, { status: fake.coverStatus });
    if (u.pathname === YT_THUMB) return Response.json({ items: [{ default: { url: 'https://i.ytimg.com/vi/x/default.jpg' } }] });
    return Response.json({ error: { message: `no route ${u.pathname}`, code: 100 } }, { status: 404 });
  });
  return fake;
}
const coverCalls = (fake) => fake.calls.filter((c) => c.path === FB_COVER);

/** A real PNG cover in a render's covers folder (inside the app's media folder, as chosenCover requires). */
function coverPng() {
  const dir = path.join(paths.media, newId('cnt'), newId('rnd'), 'covers', RUN);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'cover-1A-pro.png');
  fs.writeFileSync(file, svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="#d33"/></svg>'));
  return file;
}
const asJpeg = async (file) => {
  const out = file.replace(/\.png$/, '.upload.jpg');
  fs.copyFileSync(file, out);
  return out;
};

/** An approved video made for Instagram (so it may also go to the Page) with covers 1A/1B; 1A chosen before approval. */
async function approvedWithCover({ choose = true } = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: FB_SCOPES });
  saveAccount(db, 'youtube', { status: 'connected', scopes: YT_SCOPES });
  const item = createContentItem(db, { title: 'Cover everywhere', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  const dir = path.join(db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir, 'covers', RUN);
  fs.mkdirSync(dir, { recursive: true });
  const candidates = [['1A', 'pro', '#d33'], ['1B', 'blast', '#3d3']].map(([id, look, fill]) => {
    fs.writeFileSync(path.join(dir, `cover-${id}-${look}.png`), svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="${fill}"/></svg>`));
    return { id, look, file: `cover-${id}-${look}.png`, t: 5, issues: [] };
  });
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: 'AI *fix*', take: 'take.mp4', candidates }));
  if (choose) chooseCover(db, renderId, { run: RUN, id: '1A' });
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { db, settings, item, renderId };
}

/** The published Facebook post's row copied onto another platform (the upload itself is tested elsewhere). */
function copyPost(db, fromId, platform, { state = 'published', mode = null, remoteId = 'ytVideo01' } = {}) {
  const id = newId('pst');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    SELECT ?, content_id, ?, version_id, approval_id, ?, COALESCE(?, mode), ?, ?, ?, created_at, updated_at FROM posts WHERE id = ?`,
  id, platform, state, mode, remoteId, `https://example.invalid/${remoteId}`, state === 'published' ? nowIso() : null, fromId);
  return id;
}

async function publishedOnFacebook(t, opts) {
  const fixture = await approvedWithCover(opts);
  const fake = fakePlatforms(t);
  const [postId] = schedulePublishing(fixture.db, fixture.settings, fixture.item.id, { platforms: ['facebook'] });
  const result = await publishPost({ db: fixture.db, secrets, settings: fixture.settings, postId, job: null });
  return { ...fixture, fake, postId, result };
}

test('facebookSetReelCover: the picture itself goes to the Reel as its preferred cover; a refusal names the permissions', async (t) => {
  const fake = fakePlatforms(t);
  const file = await asJpeg(coverPng());
  assert.equal(await facebookSetReelCover({ token: 'EAApage', version: 'v26.0', videoId: '9001', file }), true);
  const [call] = fake.calls;
  assert.equal(call.method, 'POST');
  assert.equal(call.path, FB_COVER);
  assert.equal(call.body.get('is_preferred'), 'true');
  assert.equal(call.body.get('access_token'), 'EAApage');
  const source = call.body.get('source');
  assert.equal(source.size, fs.statSync(file).size, 'the file itself, no public link');
  assert.equal(source.type, 'image/jpeg');
  assert.equal(source.name, 'cover-1A-pro.upload.jpg');

  fake.coverStatus = 403;
  await assert.rejects(facebookSetReelCover({ token: 'EAApage', version: 'v26.0', videoId: '9001', file }),
    (err) => err instanceof MissingRequirementError && /Reel cover/.test(err.message) && /pages_manage_engagement/.test(err.hint) && /pages_read_user_content/.test(err.hint));
  await assert.rejects(facebookSetReelCover({ token: 'EAApage', version: 'v26.0', videoId: '../9001', file }), /unexpected video id/);
  assert.equal(fake.calls.length, 2, 'a strange video id never reaches Facebook');
});

test('Facebook cover step: the chosen cover is sent once; no choice, nothing; a refusal is a note, never an error', async () => {
  const sent = [];
  const setCover = async (file) => { sent.push(file); };
  const none = await facebookCoverStep({ cover: null, session: { videoId: '9001' }, setCover, prepare: asJpeg });
  assert.deepEqual(sent, [], 'the automatic cover is never uploaded');
  assert.equal(none.note, null);
  assert.equal(none.session.cover, undefined);

  const cover = { run: RUN, id: '1A', look: 'pro', file: coverPng() };
  const first = await facebookCoverStep({ cover, session: { videoId: '9001' }, setCover, prepare: asJpeg });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /cover-1A-pro\.upload\.jpg$/);
  assert.equal(first.session.cover, 'set');
  assert.equal(first.session.coverId, '1A');
  assert.equal(first.note, null);
  const again = await facebookCoverStep({ cover, session: first.session, setCover, prepare: asJpeg });
  assert.equal(sent.length, 1, 'a resumed publish does not send it twice');
  assert.equal(again.session, first.session);

  const refused = await facebookCoverStep({ cover, session: { videoId: '9001' }, setCover: async () => { throw new Error('Facebook did not allow the Reel cover: (#200) Permission error'); }, prepare: asJpeg });
  assert.match(refused.session.cover, /^failed: Facebook did not allow/);
  assert.match(refused.note, /^Facebook kept its own cover/);
  assert.match(refused.note, /Apply cover/, 'the note says how to try again with one click');
});

test('a Facebook Reel goes out with his chosen cover: right after it is published, once, and the post remembers it', async (t) => {
  const { db, fake, postId, result } = await publishedOnFacebook(t);
  assert.equal(result.state, 'published');
  const covers = coverCalls(fake);
  assert.equal(covers.length, 1);
  assert.match(covers[0].body.get('source').name, /^cover-1A-pro\.upload\.jpg$/);
  const finish = fake.calls.findIndex((c) => c.path === '/v26.0/111/video_reels' && c.body?.get?.('upload_phase') === 'finish');
  assert.ok(finish >= 0 && fake.calls.indexOf(covers[0]) > finish, 'after the Reel is published');
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  assert.equal(post.state, 'published');
  assert.equal(JSON.parse(post.upload_session_json).cover, 'set');
  assert.equal(post.recovery_hint, null);
  const info = postCoverInfo(db, post);
  assert.deepEqual({ cover: info.cover, coverId: info.coverId, canApplyCover: info.canApplyCover }, { cover: 'set', coverId: '1A', canApplyCover: true });
  assert.equal(info.chosenCover.choice, `${RUN}/1A`, 'what Apply cover would send now');
  db.close();
});

test('Facebook: no chosen cover, no cover call; a refused cover still publishes the Reel, with a note', async (t) => {
  const plain = await publishedOnFacebook(t, { choose: false });
  assert.equal(plain.result.state, 'published');
  assert.equal(coverCalls(plain.fake).length, 0, 'the automatic cover is never uploaded');
  assert.deepEqual(postCoverInfo(plain.db, plain.db.get('SELECT * FROM posts WHERE id = ?', plain.postId)), { cover: null, coverId: null, canApplyCover: false, chosenCover: null });
  plain.db.close();
  t.mock.restoreAll();

  const fixture = await approvedWithCover();
  const fake = fakePlatforms(t);
  fake.coverStatus = 403;
  const [postId] = schedulePublishing(fixture.db, fixture.settings, fixture.item.id, { platforms: ['facebook'] });
  const result = await publishPost({ db: fixture.db, secrets, settings: fixture.settings, postId, job: null });
  assert.equal(result.state, 'published', 'the cover never stops the video');
  const post = fixture.db.get('SELECT * FROM posts WHERE id = ?', postId);
  assert.match(JSON.parse(post.upload_session_json).cover, /^failed:/);
  assert.match(post.recovery_hint, /Facebook kept its own cover/);
  assert.equal(postCoverInfo(fixture.db, post).canApplyCover, true, 'he can try again with one click');
  fixture.db.close();
});

test('Apply cover: a posted Facebook Reel and YouTube video get the cover he has chosen now, and it is recorded', async (t) => {
  const { db, settings, fake, postId, renderId } = await publishedOnFacebook(t);
  // he picks another cover after posting, then presses Apply cover: that one goes on the Reel
  chooseCover(db, renderId, { run: RUN, id: '1B' });
  db.run("UPDATE posts SET recovery_hint = 'Facebook kept its own cover (busy): press Apply cover in Publishing → Posts to try again.' WHERE id = ?", postId);
  const applied = await applyPostCover({ db, secrets, settings, postId, expected: `${RUN}/1B` });
  assert.deepEqual(applied, { postId, platform: 'facebook', cover: { run: RUN, id: '1B', look: 'blast' } });
  const covers = coverCalls(fake);
  assert.equal(covers.length, 2);
  assert.match(covers[1].body.get('source').name, /^cover-1B-blast\.upload\.jpg$/);
  const fbPost = db.get('SELECT * FROM posts WHERE id = ?', postId);
  const fbSession = JSON.parse(fbPost.upload_session_json);
  assert.equal(fbSession.coverId, '1B');
  assert.match(fbSession.coverSha, /^[0-9a-f]{64}$/, 'the exact picture that went is kept');
  assert.equal(fbPost.recovery_hint, null, 'the old cover note is gone once the cover is on');
  assert.equal(fbSession.videoId, '9001', 'the upload record is kept');

  const ytId = copyPost(db, postId, 'youtube');
  await applyPostCover({ db, secrets, settings, postId: ytId, expected: `${RUN}/1B` });
  const yt = fake.calls.filter((c) => c.path === YT_THUMB);
  assert.equal(yt.length, 1);
  assert.equal(yt[0].query.get('videoId'), 'ytVideo01');
  assert.equal(yt[0].headers.Authorization, 'Bearer fake-access');
  assert.equal(JSON.parse(db.get('SELECT upload_session_json FROM posts WHERE id = ?', ytId).upload_session_json).thumbnail, 'set');
  const audit = db.all("SELECT target, details_json FROM audit_log WHERE action = 'post.cover' ORDER BY at");
  assert.deepEqual(audit.map((a) => a.target), [postId, ytId]);
  assert.equal(JSON.parse(audit[0].details_json).cover, `${RUN}/1B-blast`);
  assert.equal(JSON.parse(audit[0].details_json).sha256, fbSession.coverSha);
  db.close();
});

test('Apply cover says why not: Instagram, a post not published by the app, no chosen cover, paused or Export only', async (t) => {
  const { db, settings, fake, postId, renderId } = await publishedOnFacebook(t);
  const before = fake.calls.length;
  const go = (id, extra = {}) => applyPostCover({ db, secrets, settings, postId: id, expected: `${RUN}/1A`, ...extra });
  const ig = copyPost(db, postId, 'instagram', { remoteId: '17999' });
  await assert.rejects(go(ig), /Instagram does not let apps change/);
  const failed = copyPost(db, postId, 'youtube', { state: 'failed' });
  await assert.rejects(go(failed), /Only a video the app has published/);
  db.run("UPDATE posts SET mode = 'manual' WHERE id = ?", failed);
  db.run("UPDATE posts SET state = 'published' WHERE id = ?", failed);
  await assert.rejects(go(failed), /Only a video the app has published/);
  assert.equal(postCoverInfo(db, db.get('SELECT * FROM posts WHERE id = ?', failed)).canApplyCover, false);
  assert.equal(postCoverInfo(db, db.get('SELECT * FROM posts WHERE id = ?', ig)).canApplyCover, false);
  await assert.rejects(go('pst_missing'), /not found/i);

  // the cover he saw on the page is the one that goes: none named, or one chosen since (another tab, the phone), stops
  await assert.rejects(go(postId, { expected: undefined }), /which cover/i);
  await assert.rejects(go(postId, { expected: `${RUN}/1B` }), /chosen cover changed/);

  updateOps(db, { paused: { publishing: true } });
  await assert.rejects(go(postId), /paused/i);
  updateOps(db, { paused: { publishing: false }, emergencyStop: true });
  await assert.rejects(go(postId), /Emergency stop/);
  updateOps(db, { emergencyStop: false });
  await assert.rejects(go(postId, { settings: settingsFor(db, { publishing: { mode: 'export_only' } }) }), /Export only/);

  // a Page token without the cover permissions is told so before anything is sent
  saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: FB_SCOPES.filter((s) => s !== 'pages_read_user_content') });
  await assert.rejects(go(postId), (err) => err instanceof MissingRequirementError && /pages_read_user_content/.test(err.message));
  saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: FB_SCOPES });

  clearCover(db, renderId);
  await assert.rejects(go(postId), /No cover is chosen/);
  assert.equal(postCoverInfo(db, db.get('SELECT * FROM posts WHERE id = ?', postId)).canApplyCover, false);
  assert.equal(fake.calls.length, before, 'nothing reached a platform');
  db.close();
});

test('Apply cover: stopped by an emergency stop pressed meanwhile, one press at a time per post, not again within a minute', async (t) => {
  const { db, settings, fake, postId } = await publishedOnFacebook(t);
  const expected = `${RUN}/1A`;
  const before = coverCalls(fake).length;
  // the emergency stop is pressed while the picture is being made: nothing reaches Facebook
  const pressStop = async (file) => {
    updateOps(db, { emergencyStop: true });
    return asJpeg(file);
  };
  await assert.rejects(applyPostCover({ db, secrets, settings, postId, expected, prepare: pressStop }), /Emergency stop/);
  assert.equal(coverCalls(fake).length, before);
  updateOps(db, { emergencyStop: false });

  // two presses at once (laptop and phone): one goes, the other is told it is already happening
  const slow = async (file) => {
    await new Promise((r) => setTimeout(r, 50));
    return asJpeg(file);
  };
  const results = await Promise.allSettled([1, 2].map(() => applyPostCover({ db, secrets, settings, postId, expected, prepare: slow })));
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /being applied to this post right now/);
  // each press spends platform quota: not again within a minute
  await assert.rejects(applyPostCover({ db, secrets, settings, postId, expected }), /less than a minute ago/);
  assert.equal(coverCalls(fake).length, before + 1);
  db.close();
});

test('the Facebook token is asked with the permissions covers need while posting is on', () => {
  const db = freshDb();
  assert.ok(facebookScopes(settingsFor(db, { publishing: { mode: 'publish_approved' } })).includes('pages_read_user_content'));
  assert.ok(!facebookScopes(settingsFor(db, { publishing: { mode: 'export_only' } })).includes('pages_read_user_content'), 'reading only: no extra permission');
  db.close();
});

test('Publishing → Posts lists whether his cover went on each post, and Apply cover runs from the API', async (t) => {
  const { db, settings, fake, postId } = await publishedOnFacebook(t);
  const routes = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => routes.set(`${m.toUpperCase()} ${p}`, h)]));
  registerGrowth(router, { db, secrets, getSettings: () => settings, port: 0, log: { info() {}, warn() {} } });
  const call = async (key, params = {}, { body = null, viaPhone = false } = {}) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { headers: {}, viaPhone });
    const res = { writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); } };
    await routes.get(key)(req, res, params);
    return res;
  };
  const list = await call('GET /api/posts');
  const row = list.body.data.find((p) => p.id === postId);
  assert.equal(row.cover, 'set');
  assert.equal(row.coverId, '1A');
  assert.equal(row.canApplyCover, true);
  assert.equal('upload_session_json' in row, false, 'the upload record stays on this PC');
  // the button shows the picture that will go: a link the dashboard serves, never a path on this PC
  assert.equal(row.chosenCover.choice, `${RUN}/1A`);
  assert.equal(row.chosenCover.id, '1A');
  assert.match(row.chosenCover.url, /^\/files\/media\/.+\/cover-1A-pro\.png$/);
  assert.equal('file' in row.chosenCover, false);

  await assert.rejects(call('POST /api/posts/:id/cover', { id: postId }), /which cover/i);
  const applied = await call('POST /api/posts/:id/cover', { id: postId }, { body: { cover: row.chosenCover.choice }, viaPhone: true });
  assert.equal(applied.status, 200);
  assert.equal(applied.body.data.platform, 'facebook');
  assert.equal(coverCalls(fake).length, 2);
  assert.equal(db.get("SELECT actor FROM audit_log WHERE action = 'post.cover'").actor, 'phone', 'the audit says which device changed the live post');
  db.close();
});

test('W0.5: Apply cover on a Facebook Reel is refused while "Post to Facebook" is off, and sends nothing', async (t) => {
  const { db, settings, fake, postId, renderId } = await publishedOnFacebook(t);
  const before = coverCalls(fake).length;
  chooseCover(db, renderId, { run: RUN, id: '1B' });
  setFacebookSwitch(db, false);
  await assert.rejects(applyPostCover({ db, secrets, settings, postId, expected: `${RUN}/1B` }), /Post to Facebook is off/);
  assert.equal(coverCalls(fake).length, before, 'Facebook was not called');
  setFacebookSwitch(db, true);
  assert.equal((await applyPostCover({ db, secrets, settings, postId, expected: `${RUN}/1B` })).platform, 'facebook', 'on again, it works');
});
