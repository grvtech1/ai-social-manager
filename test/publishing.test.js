// Publishing gates and adapter contract tests. Platform APIs are SIMULATED by a local mock
// server — these tests never contact YouTube or Instagram and prove logic, not live access.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing, publishPost, recordManualPost } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { updateOps } from '../src/core/settings.js';
import { createWorker } from '../src/jobs/worker.js';
import { exportPackage } from '../src/publishing/export.js';

async function approvedItem(db, settings) {
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item;
}

test('a connected platform outside the approved item targets cannot be scheduled or recorded', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const item = await approvedItem(db, settings);
  db.run('UPDATE content_items SET target_platforms_json = ? WHERE id = ?', JSON.stringify(['youtube']), item.id);
  for (const platform of ['youtube', 'instagram']) saveAccount(db, platform, { status: 'connected' });
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['youtube', 'instagram'] }), /not selected/);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM posts WHERE content_id = ?', item.id).n, 0, 'atomic rollback keeps the earlier target unscheduled');
  assert.throws(() => recordManualPost(db, item.id, { platform: 'instagram', url: 'https://www.instagram.com/reel/test123/' }, settings), /not selected/);
  assert.equal(schedulePublishing(db, settings, item.id, { platforms: ['youtube'] }).length, 1);
  db.close();
});

test('a publish sheet tied to an older approval cannot create posts or jobs', async () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    const item = await approvedItem(db, settings);
    saveAccount(db, 'youtube', { status: 'connected' });
    const options = { platforms: ['youtube'], expectedApprovalId: 'replaced-approval' };
    assert.throws(() => schedulePublishing(db, settings, item.id, options), /approval changed/);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM posts WHERE content_id = ?', item.id).n, 0);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.post'").n, 0);
    const active = db.get("SELECT id FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL", item.id);
    assert.equal(schedulePublishing(db, settings, item.id, { ...options, expectedApprovalId: active.id }).length, 1);
  } finally { db.close(); }
});

test('the manual export checklist and manifest include only the chosen upload destinations', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { export: { carousel: true } });
  const item = await approvedItem(db, settings);
  const exportDir = path.join(paths.tmp, 'target-only-export');
  db.run('UPDATE content_items SET target_platforms_json = ? WHERE id = ?', JSON.stringify(['youtube']), item.id);
  const exported = await exportPackage({ db, settings, contentId: item.id, dir: exportDir });
  assert.deepEqual(exported.manifest.targetPlatforms, ['youtube']);
  const checklist = fs.readFileSync(path.join(exportDir, 'checklist.md'), 'utf8');
  assert.match(checklist, /## YouTube Shorts/);
  assert.doesNotMatch(checklist, /## Instagram Reels|Optional second post|Instagram /);
  assert.equal(fs.existsSync(path.join(exportDir, 'carousel')), false);
  assert.equal(exported.manifest.status.includes('NOT PUBLISHED'), true);
  db.close();
});

test('a publishing timeout reconciles remote state before any retry (simulated handler)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected' });
  const item = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  let reconciled = false;
  const worker = createWorker({ db, log: { info() {}, warn() {}, error() {} }, maxRunMs: () => 100, handlers: {
    'publish.post': async (_, ctx) => {
      db.run("UPDATE posts SET state = 'uploading' WHERE id = ?", postId);
      await new Promise((resolve, reject) => ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true }));
    },
    'publish.reconcile': async p => { assert.equal(p.postId, postId); reconciled = true; },
  } });
  worker.start();
  try {
    const deadline = Date.now() + 8000;
    while (!reconciled && Date.now() < deadline) await new Promise(r => setTimeout(r, 25));
    assert.equal(reconciled, true);
    assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'needs_reconciliation');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.post'").n, 1);
    assert.equal(db.get("SELECT status FROM jobs WHERE type = 'publish.post'").status, 'failed');
  } finally { await worker.stop(3000); }
});

test('publishing is blocked in export-only mode and without a connected account', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = await approvedItem(db, settings);
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['youtube'] }), /Export only/);
  const s2 = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  assert.throws(() => schedulePublishing(db, s2, item.id, { platforms: ['youtube'] }), /not connected/);
});

test('scheduling is duplicate-safe and every gate is re-checked at publish time', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected', account_name: 'Test channel' });
  const item = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'], at: new Date(Date.now() + 3600_000).toISOString() });
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['youtube'] }), /already scheduled/);

  updateOps(db, { emergencyStop: true });
  await assert.rejects(publishPost({ db, secrets: null, settings, postId }), (e) => e.paused === true);
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'scheduled', 'nothing claimed under emergency stop');
  updateOps(db, { emergencyStop: false });

  db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', new Date(Date.now() - 3 * 3600_000).toISOString(), postId);
  const r = await publishPost({ db, secrets: null, settings, postId });
  assert.equal(r.missed, true, 'hold_for_review policy: a late slot is not published automatically');
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'missed');

  const again = await publishPost({ db, secrets: null, settings, postId });
  assert.match(again.skipped, /missed/, 'a post that is not scheduled cannot be claimed twice');
});

test('edits are refused while a publish is in flight or awaiting reconciliation', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected' });
  const item = await approvedItem(db, settings);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", postId);
  const pkg = db.get('SELECT package_json FROM content_versions WHERE content_id = ?', item.id).package_json;
  assert.throws(() => addVersion(db, item.id, JSON.parse(pkg), { createdBy: 'user' }), /needs reconciliation/);
});

test('a manual post blocks a second publication on the same platform', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected' });
  const item = await approvedItem(db, settings);
  const post = recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/AbCdEf12345' });
  assert.equal(post.remote_id, 'AbCdEf12345');
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['youtube'] }), /Already posted/);
  assert.throws(() => recordManualPost(db, item.id, { platform: 'youtube', url: 'https://evil.example/shorts/x' }), /not a YouTube URL/);
});

function mockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('YouTube resumable upload resumes after an interruption without restarting (simulated API)', async () => {
  const size = 600 * 1024;
  const file = path.join(paths.tmp, 'yt-test.mp4');
  fs.mkdirSync(paths.tmp, { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(size, 7));
  let received = 0;
  let initiations = 0;
  let dropNext = true;
  const { server, base } = await mockServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'POST' && req.url.startsWith('/upload')) {
        initiations += 1;
        assert.equal(req.headers['x-upload-content-length'], String(size));
        res.writeHead(200, { Location: `${base}/session/1` });
        return res.end();
      }
      if (req.method === 'PUT' && req.url === '/session/1') {
        const range = req.headers['content-range'];
        if (range === `bytes */${size}`) {
          res.writeHead(received >= size ? 200 : 308, received ? { Range: `bytes=0-${received - 1}` } : {});
          return res.end(received >= size ? JSON.stringify({ id: 'vid123', status: { uploadStatus: 'uploaded' } }) : '');
        }
        if (dropNext && received > 0) {
          dropNext = false;
          res.writeHead(503);
          return res.end();
        }
        received += Buffer.concat(chunks).length;
        if (received >= size) {
          res.writeHead(201, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ id: 'vid123', status: { uploadStatus: 'uploaded' } }));
        }
        res.writeHead(308, { Range: `bytes=0-${received - 1}` });
        return res.end();
      }
      res.writeHead(404);
      res.end();
    });
  });
  process.env.ASM_TEST_YT_UPLOAD = `${base}/upload`;
  process.env.ASM_TEST_YT_CHUNK = String(256 * 1024);
  const { youtubeUpload } = await import(`../src/publishing/youtube.js?mock=${Date.now()}`);
  let saved = null;
  const video = await youtubeUpload({ accessToken: 't', filePath: file, resource: { snippet: { title: 'x' }, status: { privacyStatus: 'private' } }, onSession: async (s) => { saved = s; }, onProgress: () => {} });
  server.close();
  assert.equal(video.id, 'vid123');
  assert.equal(initiations, 1, 'one upload session only — no duplicate video');
  assert.equal(received, size, 'every byte sent exactly once');
  assert.ok(saved?.uri, 'session URI persisted for crash recovery');
});

test('Instagram publish resumes from saved state and never publishes a container twice (simulated API)', async () => {
  const file = path.join(paths.tmp, 'ig-test.mp4');
  fs.writeFileSync(file, Buffer.alloc(10_000, 1));
  const calls = { container: 0, upload: 0, publish: 0 };
  const { server, base } = await mockServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url.endsWith('/42/media')) {
        calls.container += 1;
        return res.end(JSON.stringify({ id: 'C1', uri: `${base}/rupload/C1` }));
      }
      if (req.url.startsWith('/rupload/')) {
        calls.upload += 1;
        assert.match(req.headers.authorization, /^OAuth /);
        return res.end(JSON.stringify({ success: true }));
      }
      if (req.url.startsWith('/v26.0/C1?')) return res.end(JSON.stringify({ status_code: 'FINISHED' }));
      if (req.url.startsWith('/v26.0/42/content_publishing_limit')) return res.end(JSON.stringify({ data: [{ quota_usage: 3, config: { quota_total: 100 } }] }));
      if (req.method === 'POST' && req.url.endsWith('/42/media_publish')) {
        calls.publish += 1;
        return res.end(JSON.stringify({ id: 'M1' }));
      }
      if (req.url.startsWith('/v26.0/M1?')) return res.end(JSON.stringify({ id: 'M1', permalink: 'https://www.instagram.com/reel/abc/' }));
      res.statusCode = 404;
      res.end('{}');
    });
  });
  process.env.ASM_TEST_IG_GRAPH = base;
  process.env.ASM_TEST_IG_POLL_MS = '10';
  const { instagramPublish } = await import(`../src/publishing/instagram.js?mock=${Date.now()}`);
  const db = freshDb();
  const settings = settingsFor(db);
  const states = [];
  const result = await instagramPublish({ token: 'tok', userId: '42', version: 'v26.0', filePath: file, settings, meta: { caption: 'hi', isAiGenerated: true }, onState: async (s) => states.push(s) });
  assert.equal(result.permalink, 'https://www.instagram.com/reel/abc/');
  // Simulate a crash after the publish step: re-running with the saved state must not publish again.
  const resumed = await instagramPublish({ token: 'tok', userId: '42', version: 'v26.0', filePath: file, settings, meta: { caption: 'hi', isAiGenerated: true }, state: states.at(-1), onState: async () => {} });
  server.close();
  assert.equal(resumed.mediaId, 'M1');
  assert.deepEqual(calls, { container: 1, upload: 1, publish: 1 });
});
