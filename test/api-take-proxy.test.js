// Editor phase 2b: POST /api/takes/:id/proxy asks for a take's light copy and GET /api/content/:id/takes names it, through
// the app's own router and error envelope (src/web/api-takes.js). No answer ever holds a folder of this PC.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { newId, nowIso } from '../src/core/util.js';
import { requestProxy, removeProxy, resetProxyQueue } from '../src/media/take-proxy.js';

async function call(router, method, url) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from([]);
  req.headers = { 'content-type': 'application/json' };
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

async function setup() {
  const db = freshDb('take-proxy-api');
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } } });
  const item = createContentItem(db, { title: 'Proxy', series: 'ai-in-30', pillar: 'news' });
  addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'test' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const add = (kind, file) => {
    const id = newId('ast');
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, 'take.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, '{}')", id, kind, file, item.id, nowIso());
    return id;
  };
  const src = path.join(paths.uploads, `take-${Date.now()}.mp4`);
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src], { timeoutMs: 60_000 });
  const takeId = add('take_video', src);
  const otherId = add('presenter_video', src);
  const router = createRouter();
  registerTakes(router, { db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings });
  return { db, item, takeId, otherId, router };
}

test('POST /api/takes/:id/proxy: making, then ready with a /files/ address; the takes list names it', async () => {
  resetProxyQueue();
  const f = await setup();
  try {
    const before = await call(f.router, 'GET', `/api/content/${f.item.id}/takes`);
    assert.equal(before.status, 200);
    assert.equal(before.body.data.takes.find((t) => t.id === f.takeId).proxyUrl, null, 'no copy yet');
    const first = await call(f.router, 'POST', `/api/takes/${f.takeId}/proxy`);
    assert.equal(first.status, 200);
    assert.ok(['making', 'skipped'].includes(first.body.data.state), first.body.data.state);
    if (first.body.data.state === 'skipped') return; // this test PC's disk is short: the editor keeps the original
    await requestProxy.idle();
    const url = `/files/media/take-proxies/${f.takeId}.v2.mp4`;
    const ready = await call(f.router, 'POST', `/api/takes/${f.takeId}/proxy`);
    assert.deepEqual(ready.body.data, { state: 'ready', url });
    const after = await call(f.router, 'GET', `/api/content/${f.item.id}/takes`);
    assert.equal(after.body.data.takes.find((t) => t.id === f.takeId).proxyUrl, url);
    assert.doesNotMatch(JSON.stringify([first.body, ready.body]), /[A-Za-z]:\\|\/Users\/|uploads/, 'no folder of this PC');
  } finally {
    removeProxy(f.takeId);
    f.db.close();
  }
});

test('POST /api/takes/:id/proxy: an unknown id and an asset that is not a take are 404s; nothing is made', async () => {
  resetProxyQueue();
  const f = await setup();
  try {
    for (const id of ['ast_nothere1', f.otherId, '..%2F..%2Fx']) {
      const r = await call(f.router, 'POST', `/api/takes/${id}/proxy`);
      assert.equal(r.status, 404, id);
      assert.equal(r.body.ok, false);
    }
    await requestProxy.idle();
    assert.equal(fs.existsSync(path.join(paths.media, 'take-proxies', `${f.otherId}.mp4`)), false);
  } finally { f.db.close(); }
});
