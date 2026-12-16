// Instagram accounts that take a Reel only from a public link: container creation that answers "The parameter
// video_url is required" (his account, 17 Oct) is recognised, and the publish step tries once more with the video
// through the temporary link (as covers and carousels go), closing the link afterwards. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { IG_LATE_LINK_RETRY_SEC, instagramCoverStep, instagramWithVideoLink } from '../src/publishing/publisher.js';
import { createShare, resolveShare, revokeAllShares, revokeShare } from '../src/publishing/shares.js';

async function mockServer(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('Instagram: "video_url is required" at container creation is recognised (needsVideoUrl)', async () => {
  const bodies = [];
  const { server, base } = await mockServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      bodies.push(new URLSearchParams(Buffer.concat(chunks).toString()));
      res.statusCode = 400;
      res.end(JSON.stringify({ error: { message: 'The parameter video_url is required', type: 'OAuthException', code: 100 } }));
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  const { instagramPublish } = await import(`../src/publishing/instagram.js?videolink=${Date.now()}`);
  const db = freshDb();
  const settings = settingsFor(db);
  const file = path.join(paths.tmp, 'ig-videolink-test.mp4');
  fs.mkdirSync(paths.tmp, { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(5_000, 1));
  await assert.rejects(
    instagramPublish({ token: 'tok', userId: '42', version: 'v26.0', filePath: file, settings, meta: { caption: 'hi', isAiGenerated: false }, onState: async () => {} }),
    (err) => err.details?.needsVideoUrl === true && /video_url is required/.test(err.message),
  );
  assert.equal(bodies[0].get('upload_type'), 'resumable');
  server.close();
  delete process.env.ASM_TEST_IG_GRAPH;
  db.close();
});

test('Instagram asking to wait says why (its code and words) and that Publish goes on from where it stopped', async () => {
  const answers = [
    { error: { code: 4, message: 'Application request limit reached', type: 'OAuthException' } },
    { error: { code: 2, is_transient: true, message: 'An unexpected error has occurred. Please retry your request later.', type: 'OAuthException' } },
  ];
  let n = 0;
  const { server, base } = await mockServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = 400;
      res.end(JSON.stringify(answers[n++ % answers.length]));
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  try {
    const { instagramPublishCarousel } = await import(`../src/publishing/instagram.js?wait=${Date.now()}`);
    const common = { token: 'tok', userId: '42', version: 'v26.0', imageUrls: ['https://x.example/a.jpg', 'https://x.example/b.jpg'], caption: 'hi', onState: async () => {} };
    await assert.rejects(instagramPublishCarousel(common), (err) => {
      assert.equal(err.message, 'Instagram asked to wait (rate limit, code 4: Application request limit reached) during carousel picture 1');
      assert.equal(err.retryable, true);
      assert.match(err.hint, /Publish again/);
      return true;
    });
    await assert.rejects(instagramPublishCarousel(common), (err) => {
      assert.match(err.message, /^Instagram asked to wait \(a temporary problem, code 2: An unexpected error has occurred/);
      assert.equal(err.retryable, true);
      return true;
    });
  } finally {
    server.close();
    delete process.env.ASM_TEST_IG_GRAPH;
  }
});

test('the publish step sends the video once more through the temporary link, and closes the link', async () => {
  const db = freshDb();
  const file = path.join(paths.media, 'ig-videolink', 'final.mp4');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(2_000, 1));
  const calls = [];
  const tunnel = { available: () => true, acquire: async () => { calls.push('open'); return { origin: 'https://able-baker-charlie-delta.trycloudflare.com', release: () => calls.push('close') }; } };
  const needs = Object.assign(new Error('Instagram container creation failed: The parameter video_url is required'), { details: { needsVideoUrl: true } });
  const urls = [];
  const publish = async (url) => {
    urls.push(url);
    if (!url) throw needs;
    return { mediaId: 'M1' };
  };
  assert.deepEqual(await instagramWithVideoLink({ db, postId: 'pst_vl1', filePath: file, tunnel, publish }), { mediaId: 'M1' });
  assert.equal(urls[0], null, 'first the upload as before');
  assert.match(urls[1], /^https:\/\/able-baker-charlie-delta\.trycloudflare\.com\/share\//, 'then the video through the temporary link');
  assert.deepEqual(calls, ['open', 'close']);

  // anything else, or no temporary link to use: the error goes on as it was
  await assert.rejects(instagramWithVideoLink({ db, postId: 'pst_vl2', filePath: file, tunnel, publish: async () => { throw new Error('Instagram rate limit'); } }), /rate limit/);
  await assert.rejects(instagramWithVideoLink({ db, postId: 'pst_vl3', filePath: file, tunnel: { available: () => false }, publish }), /video_url is required/);
  // the link closes even when the second try fails
  calls.length = 0;
  await assert.rejects(instagramWithVideoLink({ db, postId: 'pst_vl4', filePath: file, tunnel, publish: async (url) => { throw url ? new Error('Instagram could not process the video') : needs; } }), /could not process/);
  assert.deepEqual(calls, ['open', 'close']);
  db.close();
});

function videoFile(name) {
  const file = path.join(paths.media, 'ig-videolink', `${name}.mp4`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(2_000, 1));
  return file;
}
const needsLink = () => Object.assign(new Error('Instagram container creation failed: The parameter video_url is required'), { details: { needsVideoUrl: true }, status: 400 });

test('the video link lives only for the try: at most 30 minutes, and ended as soon as the try is over', async () => {
  const db = freshDb();
  const file = videoFile('lifetime');
  const tunnel = { available: () => true, acquire: async () => ({ origin: 'https://able-baker-charlie-delta.trycloudflare.com', release: () => {} }) };
  let token = null;
  let during = null;
  await instagramWithVideoLink({ db, postId: 'pst_vl5', filePath: file, tunnel, publish: async (url) => {
    if (!url) throw needsLink();
    token = url.match(/\/share\/([A-Za-z0-9_-]{40,})\.mp4$/)?.[1];
    during = resolveShare(db, token);
    return { mediaId: 'M2' };
  } });
  assert.equal(during, file, 'Instagram can fetch the video during the try');
  assert.equal(resolveShare(db, token), null, '…and nobody can after it');
  const minutes = (Date.parse(db.get('SELECT expires_at FROM media_shares WHERE token = ?', token).expires_at) - Date.now()) / 60_000;
  assert.ok(minutes > 25 && minutes <= 30, `the link expires in ${minutes.toFixed(1)} min`);
  db.close();
});

test('a temporary link that does not open keeps Instagram\'s own reason first, with the link problem after it', async () => {
  const db = freshDb();
  const file = videoFile('nolink');
  const down = { available: () => true, acquire: async () => { throw Object.assign(new Error('cloudflared could not open the temporary link'), { hint: 'Run get-cloudflared.ps1 once' }); } };
  await assert.rejects(instagramWithVideoLink({ db, postId: 'pst_vl6', filePath: file, tunnel: down, publish: async () => { throw needsLink(); } }), (err) => (
    /^Instagram container creation failed: The parameter video_url is required/.test(err.message)
    && /temporary link for the video did not open \(cloudflared could not open the temporary link\)/.test(err.message)
    && err.details.needsVideoUrl === true && err.details.linkFailed === true && err.hint === 'Run get-cloudflared.ps1 once'
  ));
  assert.equal(db.get("SELECT COUNT(*) AS n FROM media_shares WHERE post_id = 'pst_vl6'").n, 0, 'no link was made for the video');
  db.close();
});

test('at start-up every share link a stopped publish step left open is ended', () => {
  const db = freshDb();
  const file = videoFile('startup');
  const closed = createShare(db, { filePath: file, postId: 'pst_a' });
  const open = createShare(db, { filePath: file, postId: 'pst_b' });
  revokeShare(db, closed);
  assert.equal(resolveShare(db, open), file);
  assert.equal(revokeAllShares(db), 1, 'only the one still open');
  assert.equal(resolveShare(db, open), null);
  db.close();
});

test('a link whose name is late is tried again later; a pause stays a pause', async () => {
  const db = freshDb();
  const file = videoFile('latelink');
  const failing = (error) => ({ available: () => true, acquire: async () => { throw error; } });
  const publish = async () => { throw needsLink(); };
  const late = Object.assign(new Error('Cloudflare did not publish the address'), { retryable: false, details: { linkLate: true } });
  await assert.rejects(instagramWithVideoLink({ db, postId: 'pst_vl7', filePath: file, tunnel: failing(late), publish }),
    (err) => err.retryable === true && err.details.retryAfterSec === IG_LATE_LINK_RETRY_SEC && err.details.linkFailed === true);
  assert.ok(IG_LATE_LINK_RETRY_SEC <= 5 * 60, 'two 10 min waits and this still fit in the slot\'s 30 min grace');
  const paused = Object.assign(new Error('Publishing was paused'), { paused: true });
  await assert.rejects(instagramWithVideoLink({ db, postId: 'pst_vl8', filePath: file, tunnel: failing(paused), publish }), (err) => err === paused);
  await assert.rejects(instagramCoverStep({ db, cover: { file }, postId: 'pst_vl9', origin: null, tunnel: failing(paused), prepare: async (f) => f }), (err) => err === paused);
  const noCover = await instagramCoverStep({ db, cover: { file }, postId: 'pst_vl10', origin: null, tunnel: failing(late), prepare: async (f) => f });
  assert.equal(noCover.coverUrl, null, 'a cover never stops the video');
  const stopping = Object.assign(new Error('The app stopped before the temporary link was ready'), { details: { linkLate: true, appStopping: true } });
  await assert.rejects(instagramCoverStep({ db, cover: { file }, postId: 'pst_vl11', origin: null, tunnel: failing(stopping), prepare: async (f) => f }),
    (err) => err.retryable === true && err.details.appStopping === true && err.details.retryAfterSec === IG_LATE_LINK_RETRY_SEC);
  db.close();
});
