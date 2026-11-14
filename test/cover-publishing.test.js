// His chosen cover on YouTube and Instagram (14 Oct). Platform APIs are SIMULATED by a local mock server: these tests
// never contact YouTube or Instagram. Only a cover he chose is ever sent; a refused or broken cover never fails a post.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import { instagramCoverStep, youtubeCoverStep } from '../src/publishing/publisher.js';
import { chosenCover } from '../src/media/cover-choice.js';
import { resolveShare } from '../src/publishing/shares.js';
import { createShareListener } from '../src/publishing/share-listener.js';
import { svgToPng } from '../src/media/slides.js';

fs.mkdirSync(paths.media, { recursive: true });

/** A render row (not stored) whose chosen cover is a real file in its covers folder; `chosen: false` = none. */
function renderWithCover({ chosen = true } = {}) {
  const dir = path.join(paths.media, newId('c'), newId('rnd'));
  const run = '20261014T010203Z';
  fs.mkdirSync(path.join(dir, 'covers', run), { recursive: true });
  const file = path.join(dir, 'covers', run, 'cover-1B-blast.png');
  fs.writeFileSync(file, svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="#f00"/></svg>'));
  return { id: newId('rnd'), dir, cover_path: file, cover_choice_json: chosen ? JSON.stringify({ run, id: '1B', look: 'blast' }) : null };
}
const asJpeg = async (file) => {
  const out = file.replace(/\.png$/, '.upload.jpg');
  fs.copyFileSync(file, out);
  return out;
};

test('YouTube: the chosen cover is sent once; no choice, nothing is sent', async () => {
  const sent = [];
  const setThumbnail = async (file) => { sent.push(file); };
  const none = await youtubeCoverStep({ cover: chosenCover(renderWithCover({ chosen: false })), session: { videoId: 'v1' }, setThumbnail, prepare: asJpeg });
  assert.deepEqual(sent, [], 'the automatic cover is never uploaded');
  assert.equal(none.note, null);
  const first = await youtubeCoverStep({ cover: chosenCover(renderWithCover()), session: { videoId: 'v1' }, setThumbnail, prepare: asJpeg });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /cover-1B-blast\.upload\.jpg$/);
  assert.equal(first.session.thumbnail, 'set');
  assert.equal(first.note, null);
  const again = await youtubeCoverStep({ cover: chosenCover(renderWithCover()), session: first.session, setThumbnail, prepare: asJpeg });
  assert.equal(sent.length, 1, 'a resumed publish does not send it twice');
  assert.equal(again.session, first.session);
});

test('YouTube: a refusal (403) or a local failure is a note, never an error; Partner Program restriction removed (Nov 3, 2026)', async () => {
  const refused = await youtubeCoverStep({ cover: chosenCover(renderWithCover()), session: { videoId: 'v1' }, setThumbnail: async () => { throw Object.assign(new Error('YouTube thumbnail failed: forbidden'), { status: 403 }); }, prepare: asJpeg });
  assert.match(refused.session.thumbnail, /^refused:/);
  assert.match(refused.note, /YouTube did not take the cover/);
  assert.doesNotMatch(refused.note, /Partner Program/, 'Partner Program restriction removed in Nov 3 2026 doc update');
  const broken = await youtubeCoverStep({ cover: chosenCover(renderWithCover()), session: { videoId: 'v1' }, setThumbnail: async () => {}, prepare: async () => { throw new Error('ffmpeg exited with code 1'); } });
  assert.match(broken.session.thumbnail, /^failed:/);
  assert.match(broken.note, /could not be sent to YouTube \(ffmpeg exited/);
});

test('Instagram: with a tunnel the chosen cover goes as a short-lived share link; without one, a note', async () => {
  const db = freshDb();
  const render = renderWithCover();
  const linked = await instagramCoverStep({ db, cover: chosenCover(render), postId: 'pst_1', origin: 'https://laptop.tail1234.ts.net', prepare: asJpeg });
  const token = linked.coverUrl.match(/^https:\/\/laptop\.tail1234\.ts\.net\/share\/([A-Za-z0-9_-]{40,})\.jpg$/)?.[1];
  assert.ok(token, linked.coverUrl);
  assert.match(resolveShare(db, token), /cover-1B-blast\.upload\.jpg$/, 'the link serves exactly the JPEG of the chosen cover');
  assert.equal(linked.note, null);
  linked.release();                                       // a named tunnel stays as it is
  const noTunnel = await instagramCoverStep({ db, cover: chosenCover(render), postId: 'pst_2', origin: null, prepare: asJpeg });
  assert.equal(noTunnel.coverUrl, null);
  assert.match(noTunnel.note, /Instagram app/);
  const none = await instagramCoverStep({ db, cover: chosenCover(renderWithCover({ chosen: false })), postId: 'pst_3', origin: 'https://laptop.tail1234.ts.net', prepare: asJpeg });
  assert.equal(none.coverUrl, null, 'no choice: nothing shared');
  assert.equal(none.note, null);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM media_shares WHERE post_id IN ('pst_2', 'pst_3')").n, 0);
  db.close();
});

test('Instagram: with no tunnel named, the chosen cover goes through the temporary link, which the step closes', async () => {
  const db = freshDb();
  const calls = [];
  const tunnel = { available: () => true, acquire: async () => { calls.push('open'); return { origin: 'https://able-baker-charlie-delta.trycloudflare.com', release: () => calls.push('close') }; } };
  const linked = await instagramCoverStep({ db, cover: chosenCover(renderWithCover()), postId: 'pst_4', origin: null, tunnel, prepare: asJpeg });
  assert.match(linked.coverUrl, /^https:\/\/able-baker-charlie-delta\.trycloudflare\.com\/share\/[A-Za-z0-9_-]{40,}\.jpg$/);
  assert.equal(linked.note, null);
  assert.deepEqual(calls, ['open']);
  linked.release();
  assert.deepEqual(calls, ['open', 'close']);

  // No choice: no link is opened at all.
  await instagramCoverStep({ db, cover: chosenCover(renderWithCover({ chosen: false })), postId: 'pst_5', origin: null, tunnel, prepare: asJpeg });
  assert.deepEqual(calls, ['open', 'close']);

  // The link cannot open, or the cover cannot be prepared: a note (the Reel still goes), and nothing stays open.
  const down = { available: () => true, acquire: async () => { throw new Error('cloudflared could not open the temporary link'); } };
  const noLink = await instagramCoverStep({ db, cover: chosenCover(renderWithCover()), postId: 'pst_6', origin: null, tunnel: down, prepare: asJpeg });
  assert.equal(noLink.coverUrl, null);
  assert.match(noLink.note, /Instagram app/);
  await assert.rejects(instagramCoverStep({ db, cover: chosenCover(renderWithCover()), postId: 'pst_7', origin: null, tunnel, prepare: async () => { throw new Error('ffmpeg exited with code 1'); } }), /ffmpeg/);
  assert.deepEqual(calls, ['open', 'close', 'open', 'close'], 'closed when the cover could not be prepared');
  db.close();
});

async function mockServer(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('youtubeSetThumbnail sends the image with the video id; a 403 comes back as an error with its status', async () => {
  const seen = [];
  let status = 200;
  const { server, base } = await mockServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ url: req.url, type: req.headers['content-type'], auth: req.headers.authorization, bytes: Buffer.concat(chunks).length });
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(status === 200 ? '{"items":[{}]}' : JSON.stringify({ error: { code: 403, message: 'The authenticated user doesnt have permissions to upload and set custom video thumbnails.', errors: [{ reason: 'forbidden' }] } }));
    });
  });
  process.env.ASM_TEST_YT_THUMBNAILS = `${base}/thumbnails/set`;
  const { youtubeSetThumbnail } = await import(`../src/publishing/youtube.js?thumb=${Date.now()}`);
  const file = await asJpeg(renderWithCover().cover_path);
  assert.equal(await youtubeSetThumbnail({ accessToken: 'tok', videoId: 'vid 1', file }), true);
  assert.match(seen[0].url, /^\/thumbnails\/set\?videoId=vid\+1&uploadType=media$/);
  assert.equal(seen[0].type, 'image/jpeg');
  assert.equal(seen[0].auth, 'Bearer tok');
  assert.equal(seen[0].bytes, fs.statSync(file).size);
  status = 403;
  await assert.rejects(youtubeSetThumbnail({ accessToken: 'tok', videoId: 'v2', file }), (err) => err.status === 403);
  server.close();
  delete process.env.ASM_TEST_YT_THUMBNAILS;
});

test('Instagram container creation carries cover_url only when there is one', async () => {
  const bodies = [];
  const { server, base } = await mockServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url.endsWith('/42/media')) {
        bodies.push(new URLSearchParams(Buffer.concat(chunks).toString()));
        return res.end(JSON.stringify({ id: `C${bodies.length}`, uri: `${base}/rupload/C${bodies.length}` }));
      }
      if (req.url.startsWith('/rupload/')) return res.end('{"success":true}');
      if (/^\/v26\.0\/C\d\?/.test(req.url)) return res.end('{"status_code":"FINISHED"}');
      if (req.url.startsWith('/v26.0/42/content_publishing_limit')) return res.end('{"data":[{"quota_usage":1,"config":{"quota_total":100}}]}');
      if (req.method === 'POST' && req.url.endsWith('/42/media_publish')) return res.end('{"id":"M1"}');
      if (req.url.startsWith('/v26.0/M1?')) return res.end('{"id":"M1","permalink":"https://www.instagram.com/reel/x/"}');
      res.statusCode = 404;
      res.end('{}');
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  process.env.ASM_TEST_IG_POLL_MS = '10';
  const { instagramPublish } = await import(`../src/publishing/instagram.js?cover=${Date.now()}`);
  const db = freshDb();
  const settings = settingsFor(db);
  const file = path.join(paths.tmp, 'ig-cover-test.mp4');
  fs.mkdirSync(paths.tmp, { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(5_000, 1));
  const common = { token: 'tok', userId: '42', version: 'v26.0', filePath: file, settings, meta: { caption: 'hi', isAiGenerated: false }, onState: async () => {} };
  await instagramPublish({ ...common, coverUrl: 'https://laptop.tail1234.ts.net/share/abc' });
  await instagramPublish({ ...common });
  server.close();
  assert.equal(bodies[0].get('cover_url'), 'https://laptop.tail1234.ts.net/share/abc');
  assert.equal(bodies[1].has('cover_url'), false);
  db.close();
});

async function freePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

test('the share listener opens while a valid tunnel is named on this PC, whatever the upload method', async () => {
  const db = freshDb();
  const listener = createShareListener({ db, port: await freePort(), host: '127.0.0.1', mediaDir: paths.media, log: { info: () => {}, warn: () => {} } });
  try {
    listener.sync(null);
    assert.equal(listener.isOpen(), false);
    listener.sync('https://laptop.tail1234.ts.net');
    for (let i = 0; i < 100 && !listener.isOpen(); i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.equal(listener.isOpen(), true);
    listener.sync(null);
    assert.equal(listener.isOpen(), false);
  } finally {
    listener.close();
    db.close();
  }
});
