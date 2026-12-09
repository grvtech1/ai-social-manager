// Facebook Reels from the Studio: Facebook follows Instagram (a video made for Instagram may also go to the Page), a
// publish runs start → upload → finish with the approved Instagram caption and records the Reel's link and numbers,
// and a crash is reconciled from Facebook's own state instead of publishing twice.
// The Graph API is SIMULATED by a local mock server: these tests never contact Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';

const PAGE = { page_token: 'EAApage', page_id: '111', page_name: 'AI PopUp' };
const secrets = { has: () => false, get: async () => null, getJson: async (k) => (k === 'facebook_tokens' ? PAGE : null) };
const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_engagement', 'read_insights'];
const remote = { reel: null, reels: [], finishes: [], uploads: [], calls: { start: 0, upload: 0, finish: 0 } };
let mods = null;

/** The mock Graph API, and the app modules loaded only after it (they read its address when they load). */
async function setup() {
  if (mods) return mods;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && url.pathname === '/v26.0/111/video_reels') {
        if (body.get('upload_phase') === 'start') {
          remote.calls.start += 1;
          return res.end(JSON.stringify({ video_id: '9001' }));
        }
        remote.calls.finish += 1;
        remote.finishes.push(body);
        return res.end('{"success":true}');
      }
      if (url.pathname === '/rupload/v26.0/9001') {
        remote.calls.upload += 1;
        remote.uploads.push(Buffer.concat(chunks).toString());
        return res.end('{"success":true}');
      }
      if (req.method === 'GET' && url.pathname === '/v26.0/111/video_reels') return res.end(JSON.stringify({ data: remote.reels }));
      if (url.pathname === '/v26.0/9001/video_insights') return res.end(JSON.stringify({ data: [{ name: 'fb_reels_total_plays', values: [{ value: 77 }] }, { name: 'post_impressions_unique', values: [{ value: 120 }] }] }));
      if (url.pathname === '/v26.0/9001') return res.end(JSON.stringify(remote.reel));
      res.statusCode = 404;
      return res.end('{"error":{"message":"no route","code":100}}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.ASM_TEST_FB_GRAPH = base;
  process.env.ASM_TEST_FB_RUPLOAD = `${base}/rupload`;
  process.env.ASM_TEST_FB_POLL_MS = '5';
  mods = {
    ...(await import('../src/publishing/publisher.js')),
    ...(await import('../src/content/store.js')),
    ...(await import('../src/scripting/template.js')),
    ...(await import('../src/research/ideas.js')),
    ...(await import('../src/publishing/oauth.js')),
    ...(await import('../src/analytics/collect.js')),
  };
  return mods;
}

async function approvedItem(m, db, settings, targets = null) {
  const item = m.createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = m.addVersion(db, item.id, m.packageFromIdea(m.getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await m.approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  if (targets) db.run('UPDATE content_items SET target_platforms_json = ? WHERE id = ?', JSON.stringify(targets), item.id);
  return item;
}

const publishedReel = { status: { video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } }, permalink_url: '/reel/9001/' };

test('Facebook follows Instagram: a video made for Instagram may also go to the Page, a YouTube-only one may not', async () => {
  const m = await setup();
  const db = freshDb('fb-targets');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  m.saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: SCOPES });
  const forInstagram = await approvedItem(m, db, settings);
  assert.deepEqual(forInstagram.targetPlatforms, ['youtube', 'instagram']);
  assert.equal(m.schedulePublishing(db, settings, forInstagram.id, { platforms: ['facebook'] }).length, 1);
  const youtubeOnly = await approvedItem(m, db, settings, ['youtube']);
  assert.throws(() => m.schedulePublishing(db, settings, youtubeOnly.id, { platforms: ['facebook'] }), /not selected/);
  assert.throws(() => m.recordManualPost(db, youtubeOnly.id, { platform: 'facebook', url: 'https://www.facebook.com/reel/1234567890' }, settings), /not selected/);
  const notEnabled = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram'] } });
  const another = await approvedItem(m, db, settings);
  assert.throws(() => m.schedulePublishing(db, notEnabled, another.id, { platforms: ['facebook'] }), /not enabled in Setup/);
  db.close();
});

test('a Facebook Reel is published with the approved Instagram caption, once; its link and numbers are kept', async () => {
  const m = await setup();
  const db = freshDb('fb-reel');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  m.saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: SCOPES });
  const item = await approvedItem(m, db, settings);
  remote.reel = publishedReel;
  const before = { ...remote.calls };
  const [postId] = m.schedulePublishing(db, settings, item.id, { platforms: ['facebook'] });
  const result = await m.publishPost({ db, secrets, settings, postId, job: null });
  assert.equal(result.state, 'published');
  assert.equal(result.url, 'https://www.facebook.com/reel/9001/');
  const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
  assert.equal(post.platform, 'facebook');
  assert.equal(post.state, 'published');
  assert.equal(post.remote_id, '9001');
  assert.deepEqual({ start: remote.calls.start - before.start, upload: remote.calls.upload - before.upload, finish: remote.calls.finish - before.finish }, { start: 1, upload: 1, finish: 1 });
  const pkg = m.getVersion(db, post.version_id).package;
  assert.equal(remote.finishes.at(-1).get('description'), pkg.platforms.instagram.caption, 'the approved caption, word for word');
  assert.equal(pkg.platforms.instagram.isAiGenerated, true, 'this package has the synthetic-voice disclosure');
  assert.equal(remote.finishes.at(-1).get('is_ai_generated'), 'true', 'the Facebook copy carries the same Meta AI label as Instagram');
  assert.throws(() => m.schedulePublishing(db, settings, item.id, { platforms: ['facebook'] }), /Already posted on facebook/);

  const snap = await m.collectSnapshot({ db, secrets, settings, postId, label: '24h' });
  assert.equal(snap.metrics, 1);
  const seen = Object.fromEntries(db.all("SELECT metric, value FROM metric_observations WHERE post_id = ? AND platform = 'facebook'", postId).map((r) => [r.metric, r.value]));
  assert.deepEqual(seen, { views: 77 }, 'reach is no longer asked for (Facebook refuses it for Reels)');
  db.close();
});

test('after a crash Facebook\'s own state decides: published → recorded, not there → published again within the grace (else missed), never a second Reel', async () => {
  const m = await setup();
  const db = freshDb('fb-reconcile');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  m.saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: SCOPES });
  const finishesBefore = remote.calls.finish;

  // The finish went out just before the crash: Facebook says published.
  const a = await approvedItem(m, db, settings);
  const [pa] = m.schedulePublishing(db, settings, a.id, { platforms: ['facebook'] });
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = ? WHERE id = ?", JSON.stringify({ videoId: '9001', uploaded: true, finishSent: true }), pa);
  remote.reel = publishedReel;
  const ra = await m.reconcilePost({ db, secrets, settings, postId: pa });
  assert.equal(ra.state, 'published');
  assert.equal(db.get('SELECT remote_url FROM posts WHERE id = ?', pa).remote_url, 'https://www.facebook.com/reel/9001/');

  // No video id saved, but the Reel is on the Page with the same description, made after this post's attempt began:
  // found, not posted again.
  const b = await approvedItem(m, db, settings);
  const [pb] = m.schedulePublishing(db, settings, b.id, { platforms: ['facebook'] });
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = '{}' WHERE id = ?", pb);
  db.run('INSERT INTO publish_attempts (post_id, attempt_no, started_at) VALUES (?, 1, ?)', pb, new Date(Date.now() - 60_000).toISOString());
  const caption = m.getVersion(db, db.get('SELECT version_id FROM posts WHERE id = ?', pb).version_id).package.platforms.instagram.caption;
  // Yesterday's Reel with the same description comes first in the list: it is never taken for this one.
  remote.reels = [
    { id: '444', description: caption, created_time: new Date(Date.now() - 20 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+0000'), permalink_url: 'https://www.facebook.com/reel/444/' },
    { id: '555', description: caption, created_time: new Date().toISOString(), permalink_url: 'https://www.facebook.com/reel/555/' },
  ];
  const rb = await m.reconcilePost({ db, secrets, settings, postId: pb });
  assert.equal(rb.state, 'published');
  assert.equal(db.get('SELECT remote_id FROM posts WHERE id = ?', pb).remote_id, '555');

  // Nothing there, still within the slot's grace: queued to publish again (no duplicate possible); the reconciliation
  // itself never publishes.
  const c = await approvedItem(m, db, settings);
  const [pc] = m.schedulePublishing(db, settings, c.id, { platforms: ['facebook'] });
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = '{}' WHERE id = ?", pc);
  remote.reels = [];
  const rc = await m.reconcilePost({ db, secrets, settings, postId: pc });
  assert.equal(rc.resumed, true);
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', pc).state, 'scheduled');
  assert.equal(remote.calls.finish, finishesBefore, 'reconciliation never publishes');
  // Past the grace: missed, safe to publish by hand later.
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = '{}', scheduled_at = ? WHERE id = ?", new Date(Date.now() - 3 * 3600_000).toISOString(), pc);
  const late = await m.reconcilePost({ db, secrets, settings, postId: pc });
  assert.equal(late.safeToRetry, true);
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', pc).state, 'missed');
  assert.equal(remote.calls.finish, finishesBefore);
  db.close();
});

test('Facebook links: Reels and Page videos give their id; a short fb.watch link asks for the full one', async () => {
  const { parsePostUrl } = await import('../src/publishing/post-url.js');
  assert.equal(parsePostUrl('facebook', 'https://www.facebook.com/reel/1234567890123').remoteId, '1234567890123');
  assert.equal(parsePostUrl('facebook', 'https://m.facebook.com/aipopup/videos/987654321/').remoteId, '987654321');
  assert.equal(parsePostUrl('facebook', 'https://www.facebook.com/watch/?v=55555555').remoteId, '55555555');
  assert.throws(() => parsePostUrl('facebook', 'https://fb.watch/abc123/'), /full facebook\.com\/reel/);
  assert.throws(() => parsePostUrl('facebook', 'https://www.instagram.com/reel/abc/'), /not a Facebook URL/);
  assert.throws(() => parsePostUrl('facebook', 'https://www.facebook.com/aipopup'), /post ID/);
  assert.throws(() => parsePostUrl('facebook', 'https://www.facebook.com.evil.example/reel/1234567'), /not a Facebook URL/);
});

test('a video longer than a Reel goes to Facebook as its Facebook version; without one it is not sent', async () => {
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');
  const m = await setup();
  const db = freshDb('fb-long');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  m.saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: SCOPES });
  const item = await approvedItem(m, db, settings);
  const render = db.get('SELECT * FROM renders WHERE content_id = ?', item.id);
  db.run('UPDATE renders SET duration_s = 118 WHERE id = ?', render.id);
  remote.reel = publishedReel;
  // 9 Dec: 5 posts failed at publish time ("longer than 90 s with no Facebook version"). Scheduling now refuses at
  // once, says what to do, and starts the Facebook version itself (one job, however often he presses).
  const fbJobs = () => db.all("SELECT payload_json FROM jobs WHERE type = 'content.fb_version' AND status = 'queued'").map((j) => JSON.parse(j.payload_json));
  for (let press = 0; press < 2; press += 1) {
    assert.throws(() => m.schedulePublishing(db, settings, item.id, { platforms: ['facebook'] }),
      (err) => /Facebook version is not made yet/.test(err.message) && /started making/.test(err.hint) && /Untick Facebook/.test(err.hint));
  }
  assert.deepEqual(fbJobs(), [{ renderId: render.id, manual: true }], 'the Facebook version is started once');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND platform = 'facebook'", item.id).n, 0, 'no post that can only fail');
  assert.equal(m.facebookNotReady(db, item.id).error.message.includes('not made yet'), true);
  // Made by that job (marked for review): he confirms it first.
  fsMod.writeFileSync(pathMod.join(render.dir, 'final_fb.mp4'), 'the facebook cut');
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ fbVersion: { file: 'final_fb.mp4', seconds: 86, sceneIds: [], dropped: ['s2'], needsReview: true, manual: true, reviewedAt: null } }), render.id);
  assert.throws(() => m.schedulePublishing(db, settings, item.id, { platforms: ['facebook'] }), /creator has not confirmed/);
  db.run('UPDATE renders SET timings_json = ? WHERE id = ?', JSON.stringify({ fbVersion: { file: 'final_fb.mp4', seconds: 86, sceneIds: [], dropped: ['s2'], needsReview: true, manual: true, reviewedAt: '2026-12-09T10:00:00Z' } }), render.id);
  assert.equal(m.facebookNotReady(db, item.id), null);
  const [postId] = m.schedulePublishing(db, settings, item.id, { platforms: ['facebook'] });
  // The publish step still refuses on its own if the Facebook file went missing after scheduling.
  fsMod.renameSync(pathMod.join(render.dir, 'final_fb.mp4'), pathMod.join(render.dir, 'moved.mp4'));
  const before = remote.calls.start;
  await assert.rejects(m.publishPost({ db, secrets, settings, postId, job: null }), /Facebook version is not made yet/);
  assert.equal(remote.calls.start, before, 'nothing was sent to Facebook');
  fsMod.renameSync(pathMod.join(render.dir, 'moved.mp4'), pathMod.join(render.dir, 'final_fb.mp4'));
  const [retryId] = db.all("SELECT id FROM posts WHERE content_id = ? AND platform = 'facebook'", item.id).map((p) => p.id);
  db.run("UPDATE posts SET state = 'pending', last_error = NULL WHERE id = ?", retryId);
  const result = await m.publishPost({ db, secrets, settings, postId: retryId, job: null });
  assert.equal(result.state, 'published');
  assert.equal(remote.uploads.at(-1), 'the facebook cut', 'the Facebook version went up, not the whole video');
  db.close();
});
