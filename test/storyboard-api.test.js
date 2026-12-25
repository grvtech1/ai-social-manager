// The AI Edit tab's API on a real app process: the facts and Facebook cut of a script, a storyboard
// made by the worker (no AI key here, so by the rules; no page needs a browser), its approval (it
// waits for his recording instead of rendering), the recording card and the AI choice.
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 20800 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-story-api-'));
let child;
let token;
let cookie;
let db;
let item;

async function waitFor(fn, ms = 120000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const r = await fn();
      if (r) return r;
    } catch {
      // not ready
    }
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 300));
  }
}

const get = (p) => fetch(`${base}${p}`, { headers: { Cookie: cookie } });
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body ?? {}) });
const put = (p, body) => fetch(`${base}${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body) });
const json = async (r) => ({ status: r.status, body: await r.json() });

test.before(async () => {
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_DATA_DIR: dataDir }, stdio: 'ignore' });
  await waitFor(async () => (await fetch(`${base}/api/health`)).ok);
  cookie = `asm_session=${fs.readFileSync(path.join(dataDir, 'session.key'), 'utf8').trim()}`;
  token = (await (await get('/')).text()).match(/name="csrf-token" content="([^"]+)"/)[1];
  // His own recording is the voice: an approved storyboard waits for it instead of rendering.
  assert.equal((await put('/api/settings', { production: { voice: { provider: 'upload' } } })).status, 200);
  db = openDatabase(path.join(dataDir, 'app.db'));
  item = createContentItem(db, { title: 'Tokens', series: 'ai-in-30', pillar: 'tutorial' });
  addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), getSettings(db)), { createdBy: 'template' });
});

test.after(async () => {
  try {
    db?.raw.close();
    await post('/api/ops/shutdown');
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((r) => child.once('exit', r));
    }
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      // Windows can hold the SQLite file briefly; the OS temp cleaner removes it later.
    }
  }
});

test('GET storyboard before one is made: the facts, the Facebook cut, the free AI', async () => {
  const { status, body } = await json(await get(`/api/content/${item.id}/storyboard`));
  assert.equal(status, 200);
  const d = body.data;
  assert.equal(d.storyboard, null);
  assert.equal(d.points.length, packageFromIdea(getIdea('token-basics'), getSettings(db)).scenes.length);
  assert.ok(Array.isArray(d.facts.claims) && Array.isArray(d.facts.dates));
  assert.equal(typeof d.fbCut.needed, 'boolean');
  assert.deepEqual([d.ai.mode, d.ai.gemini, d.ai.lastModel], ['free', false, null]);
  assert.equal(d.job, null);
  assert.equal((await post(`/api/content/${item.id}/storyboard/approve`)).status, 422, 'nothing to approve yet');
});

// The worker may be busy with its start-up jobs (a research run reads the web) before it gets to this one.
test('POST storyboard: the worker makes it (by the rules without an AI key); approval waits for his recording', { timeout: 180000 }, async () => {
  const made = await json(await post(`/api/content/${item.id}/storyboard`));
  assert.equal(made.status, 202);
  assert.equal(made.body.data.type, 'content.storyboard');
  const sb = await waitFor(async () => {
    const d = (await json(await get(`/api/content/${item.id}/storyboard`))).body.data;
    return d.storyboard ? d : null;
  });
  assert.equal(sb.storyboard.by, 'rules');
  assert.equal(sb.job.status, 'succeeded');
  assert.equal(sb.points[0].kind, 'face', 'the hook is his face');
  assert.ok(sb.points.every((p) => p.storyboard?.why));
  const approved = await json(await post(`/api/content/${item.id}/storyboard/approve`));
  assert.equal(approved.status, 200);
  assert.ok(approved.body.data.waitingFor, JSON.stringify(approved.body));
  const after = (await json(await get(`/api/content/${item.id}/storyboard`))).body.data;
  assert.ok(after.storyboard.approvedAt);
});

test('recording card and the AI choice: the card as data and Markdown; main AI only when he picks it', async () => {
  const { status, body } = await json(await get(`/api/content/${item.id}/recording-card`));
  assert.equal(status, 200);
  assert.ok(body.data.card.shots.length > 2);
  assert.equal(body.data.card.storyboardApproved, true);
  assert.match(body.data.markdown, /## Shots/);
  assert.equal((await put('/api/settings', { aiEdit: { ai: 'main' } })).status, 200);
  assert.equal((await json(await get(`/api/content/${item.id}/storyboard`))).body.data.ai.mode, 'main');
  assert.equal((await put('/api/settings', { aiEdit: { ai: 'paid' } })).status, 422, 'only free or main');
});

test('GET storyboard names the version and the plan; approve and layout refuse an older version, the older screen (none sent) still works', async () => {
  const d = (await json(await get(`/api/content/${item.id}/storyboard`))).body.data;
  assert.match(d.versionId, /^ver_/);
  assert.equal(d.plan.approved, true, 'approved a moment ago for exactly this plan');
  assert.ok(d.points.every((p) => p.seconds > 0 && p.approx === true), 'no voice here: about');
  assert.deepEqual(d.plan.afterApprove, { renders: false, aiClips: null, waitsFor: 'your voice recording' });
  const stale = await json(await post(`/api/content/${item.id}/storyboard/approve`, { versionId: 'ver_old' }));
  assert.equal(stale.status, 409);
  assert.match(stale.body.error.message, /older version/);
  assert.equal((await put(`/api/content/${item.id}/storyboard/${d.points[1].sceneId}/layout`, { layout: 'face', versionId: 'ver_old' })).status, 409);
  const again = await json(await post(`/api/content/${item.id}/storyboard/approve`, { versionId: d.versionId }));
  assert.deepEqual([again.status, again.body.data.already], [200, true]);
  const laterScreen = await json(await put(`/api/content/${item.id}/storyboard/${d.points[1].sceneId}/layout`, { layout: 'face' }));
  assert.equal(laterScreen.status, 200, JSON.stringify(laterScreen.body.error));
});
