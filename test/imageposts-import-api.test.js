// A5 wiring: what the Posts API tells the page about an imported design, "Copy to template" and "Run checks again".
// Same harness as imageposts-slide-order.test.js (routes called in-process). Synthetic pictures; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { saveImport } from '../src/imageposts/import-save.js';
import { createImagePost, getImagePost } from '../src/imageposts/store.js';
import { CLASSIC_SAMPLE } from '../src/imageposts/templates/samples.js';
import { registerImagePosts, summary } from '../src/web/api-imageposts.js';
import { t4Post, writeArt } from './import-fixture.js';

function setup() {
  const db = freshDb('import-api');
  const settings = settingsFor(db);
  const routes = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => routes.set(`${m.toUpperCase()} ${p}`, h)]));
  registerImagePosts(router, { db, getSettings: () => settings, quickTunnel: null });
  const call = async (key, params = {}, body = null) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { headers: {} });
    const res = { writeHead(status) { this.status = status; }, end(text) { this.body = JSON.parse(text); }, setHeader() {} };
    await routes.get(key)(req, res, params, new URL('http://127.0.0.1/x'));
    return res;
  };
  return { db, call };
}

let n = 0;
async function imported(db) {
  const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? os.tmpdir(), 'a5-api-'));
  const { post } = await saveImport({ db, opId: `op_api_${String(++n).padStart(4, '0')}`, post: t4Post(), art: writeArt(dir, 10), lookup: async () => ({ s1: 'evd_api000000001' }) });
  return { post, dir };
}

test('the summary carries importStatus and the state of the checks (null for a normal post)', async () => {
  const { db } = setup();
  const { post } = await imported(db);
  const s = summary(getImagePost(db, post.id));
  assert.equal(s.importStatus, 'saved_unchecked');
  assert.equal(s.importChecks, 'pending');
  const normal = createImagePost(db, { kind: 'work', title: 'Plain', origin: 'manual' });
  assert.equal(summary(normal).importStatus, null);
  assert.equal(summary(normal).importChecks, null);
  db.run("UPDATE image_posts SET generation_json = ? WHERE id = ?", JSON.stringify({ method: 'import', at: 'x' }), normal.id);
  assert.equal(summary(getImagePost(db, normal.id)).importStatus, 'legacy_unverified');
});

test('the list and the detail routes show the status, and the detail says whether checks are running', async () => {
  const { db, call } = setup();
  const { post } = await imported(db);
  const list = await call('GET /api/image-posts', {});
  assert.equal(list.body.data.find((p) => p.id === post.id).importStatus, 'saved_unchecked');
  const detail = await call('GET /api/image-posts/:id', { id: post.id });
  assert.equal(detail.body.data.importStatus, 'saved_unchecked');
  assert.equal(detail.body.data.checking, true, 'the save queued the checks');
  assert.equal(JSON.stringify(detail.body.data.generation).includes('"png":'), false, 'no local picture paths in what the page receives');
});

test('copy-to-template makes a new draft (201) and the import stays; a normal post or a bad look is refused', async () => {
  const { db, call } = setup();
  const { post } = await imported(db);
  const before = getImagePost(db, post.id);
  const r = await call('POST /api/image-posts/:id/copy-to-template', { id: post.id }, { template: 'classic' });
  assert.equal(r.status, 201);
  assert.notEqual(r.body.data.post.id, post.id);
  assert.equal(r.body.data.post.importStatus, null);
  assert.equal(r.body.data.post.state, 'generating');
  assert.equal(r.body.data.job.type, 'imagepost.make');
  assert.deepEqual(getImagePost(db, post.id), before);
  const again = await call('POST /api/image-posts/:id/copy-to-template', { id: post.id }, null);
  assert.equal(again.status, 201, 'no body: the same look');
  await assert.rejects(call('POST /api/image-posts/:id/copy-to-template', { id: r.body.data.post.id }, {}), (e) => e.status === 409);
  await assert.rejects(call('POST /api/image-posts/:id/copy-to-template', { id: post.id }, { template: 'nope' }), (e) => e.status === 422);
  await assert.rejects(call('POST /api/image-posts/:id/copy-to-template', { id: post.id }, { template: 'quiz' }), (e) => e.status === 422);
  await assert.rejects(call('POST /api/image-posts/:id/copy-to-template', { id: 'ip_missing' }, {}), (e) => e.status === 404);
});

test('run-checks queues a new check only when none is running, and only for a saved design that is not verified', async () => {
  const { db, call } = setup();
  const { post } = await imported(db);
  await assert.rejects(call('POST /api/image-posts/:id/run-checks', { id: post.id }, {}), (e) => e.status === 409 && /already running/.test(e.message));
  db.run("UPDATE jobs SET status = 'failed' WHERE type = 'imagepost.import_check'");
  const r = await call('POST /api/image-posts/:id/run-checks', { id: post.id }, {});
  assert.equal(r.status, 202);
  assert.equal(r.body.data.job.type, 'imagepost.import_check');
  db.run("UPDATE jobs SET status = 'failed' WHERE type = 'imagepost.import_check'");
  const second = await call('POST /api/image-posts/:id/run-checks', { id: post.id }, {});
  assert.notEqual(second.body.data.job.id, r.body.data.job.id, 'a new job each attempt');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'imagepost.import_check'").n, 3);
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'imagepost.import_check'");
  db.run("UPDATE image_posts SET generation_json = json_set(generation_json, '$.import.checks', 'passed') WHERE id = ?", post.id);
  await assert.rejects(call('POST /api/image-posts/:id/run-checks', { id: post.id }, {}), (e) => e.status === 409);
  const plain = createImagePost(db, { kind: 'work', title: 'Plain', origin: 'manual' });
  await assert.rejects(call('POST /api/image-posts/:id/run-checks', { id: plain.id }, {}), (e) => e.status === 409);
});

test('two run-checks requests at once queue one job (the other is told the checks are running)', async () => {
  const { db, call } = setup();
  const { post } = await imported(db);
  db.run("UPDATE jobs SET status = 'failed' WHERE type = 'imagepost.import_check'");
  const results = await Promise.allSettled([call('POST /api/image-posts/:id/run-checks', { id: post.id }, {}), call('POST /api/image-posts/:id/run-checks', { id: post.id }, {})]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'imagepost.import_check' AND status = 'queued'").n, 1);
});

test('"rewrite with the AI" refuses an imported design: it is not set aside and no unrelated post is made', async () => {
  const { db, call } = setup();
  const { post } = await imported(db);
  const posts = db.get('SELECT COUNT(*) AS n FROM image_posts').n;
  const before = getImagePost(db, post.id);
  await assert.rejects(call('POST /api/image-posts/:id/rewrite', { id: post.id }, {}), (e) => e.status === 409 && /imported design/.test(e.message));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM image_posts').n, posts);
  assert.deepEqual(getImagePost(db, post.id), before);
});

test('the edit routes refuse an imported design with the plain reason', async () => {
  const { db, call } = setup();
  const { post } = await imported(db);
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'imagepost.import_check'");
  const spec = getImagePost(db, post.id).spec;
  for (const [key, body] of [['PUT /api/image-posts/:id/slides', { slides: spec.slides }], ['POST /api/image-posts/:id/slides/move', { index: 1, to: 2 }], ['POST /api/image-posts/:id/slides/duplicate', { index: 1 }]]) {
    await assert.rejects(call(key, { id: post.id }, body), (e) => e.status === 409 && /imported design/.test(e.message), key);
  }
  assert.ok(CLASSIC_SAMPLE);
});
