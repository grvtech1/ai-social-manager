// Reconciliation of YouTube and Instagram posts end to end, against a simulated platform: when nothing of the post is
// on the platform it is published again within the slot's grace (one job, however often the check runs), marked
// missed after it, and an upload in progress is never touched. These tests never contact YouTube or Instagram.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';

const remote = { ytItems: [], igMedia: [], calls: { yt: 0, ig: 0 } };
const secrets = {
  has: () => false,
  get: async () => null,
  getJson: async (k) => ({
    youtube_tokens: { refresh_token: 'r', access_token: 'yt-token', expires_at: Date.now() + 3600_000 },
    instagram_tokens: { access_token: 'ig-token', user_id: '42', expires_at: Date.now() + 3600_000 },
  })[k] ?? null,
};
let mods = null;

/** The simulated platforms, and the app modules loaded only after them (they read the addresses when they load). */
async function setup() {
  if (mods) return mods;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/yt/playlistItems') {
      remote.calls.yt += 1;
      return res.end(JSON.stringify({ items: remote.ytItems }));
    }
    if (/^\/ig\/[^/]+\/42\/media$/.test(url.pathname)) {
      remote.calls.ig += 1;
      return res.end(JSON.stringify({ data: remote.igMedia }));
    }
    res.statusCode = 404;
    return res.end('{"error":{"message":"no route"}}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.ASM_TEST_YT_API = `${base}/yt`;
  process.env.ASM_TEST_IG_GRAPH = `${base}/ig`;
  mods = {
    ...(await import('../src/publishing/publisher.js')),
    ...(await import('../src/content/store.js')),
    ...(await import('../src/scripting/template.js')),
    ...(await import('../src/research/ideas.js')),
    ...(await import('../src/publishing/oauth.js')),
  };
  return mods;
}

async function waitingPost(m, db, settings, platform) {
  m.saveAccount(db, platform, { status: 'connected', details: platform === 'youtube' ? { uploadsPlaylist: 'UU1' } : {} });
  const item = m.createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = m.addVersion(db, item.id, m.packageFromIdea(m.getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await m.approve(db, item.id, { versionId: v.id, acknowledged: ['disclosure.ai'] });
  const [postId] = m.schedulePublishing(db, settings, item.id, { platforms: [platform] });
  db.run("UPDATE posts SET state = 'needs_reconciliation', upload_session_json = '{}' WHERE id = ?", postId);
  return postId;
}
const jobsFor = (db, postId) => db.all("SELECT idempotency_key, status FROM jobs WHERE type = 'publish.post' AND payload_json LIKE ?", `%${postId}%`).filter((j) => /nothing-found/.test(j.idempotency_key ?? ''));

for (const platform of ['youtube', 'instagram']) {
  test(`${platform}: nothing on the platform → published again within the grace (one job however often it is checked), missed after it`, async () => {
    const m = await setup();
    const db = freshDb(`reconcile-${platform}`);
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    remote.ytItems = [];
    remote.igMedia = [];
    const postId = await waitingPost(m, db, settings, platform);
    const before = { ...remote.calls };
    const first = await m.reconcilePost({ db, secrets, settings, postId });
    assert.equal(first.resumed, true, JSON.stringify(first));
    assert.ok(remote.calls.yt + remote.calls.ig > before.yt + before.ig, 'the platform was really asked');
    assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'scheduled');
    // Checked again (a crash, or "Check the platform" pressed twice): still one job to publish it.
    await m.reconcilePost({ db, secrets, settings, postId });
    assert.equal(jobsFor(db, postId).length, 1);

    db.run("UPDATE posts SET state = 'needs_reconciliation', scheduled_at = ? WHERE id = ?", new Date(Date.now() - 3 * 3600_000).toISOString(), postId);
    const late = await m.reconcilePost({ db, secrets, settings, postId });
    assert.equal(late.safeToRetry, true);
    assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'missed');
    db.close();
  });
}

test('an upload in progress is never touched by a reconciliation', async () => {
  const m = await setup();
  const db = freshDb('reconcile-uploading');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const postId = await waitingPost(m, db, settings, 'youtube');
  db.run("UPDATE posts SET state = 'uploading', upload_session_json = ? WHERE id = ?", JSON.stringify({ uri: 'http://x/session' }), postId);
  const r = await m.reconcilePost({ db, secrets, settings, postId });
  assert.equal(r.state, 'uploading');
  const post = db.get('SELECT state, upload_session_json FROM posts WHERE id = ?', postId);
  assert.equal(post.state, 'uploading');
  assert.match(post.upload_session_json, /session/, 'its upload session is kept');
  db.close();
});
