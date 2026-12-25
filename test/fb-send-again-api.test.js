// "Send to Facebook again" over HTTP, on a real app process: CSRF, an explicit confirmation, one job per press, and
// no other publish route can carry the permission. The worker is paused and graph.facebook.com is pointed at a port
// nothing answers on: nothing is ever sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addApprovedPost, connectFacebook } from './fb-post-helpers.js';
import { settingsFor } from './helpers.js';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { updateOps } from '../src/core/settings.js';
import { setFbState } from '../src/imageposts/store.js';
import { listJobs } from '../src/jobs/queue.js';
import { phoneBlocked } from '../src/web/phone.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 19000 + Math.floor(Math.random() * 400) * 2;
const base = `http://127.0.0.1:${port}`;
const FIRST = '2026-11-25T08:00:00.000Z';
let child;
let db;
let post;
let token;
let cookie;

async function waitFor(fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) {
    const result = await fn();
    if (result) return result;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 400));
  }
}

const call = async (method, p, body, headers = {}) => {
  const res = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie, ...headers }, ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }) });
  return { status: res.status, ...(await res.json()) };
};
const again = (body = { confirm: true, sentAt: FIRST }, headers) => call('POST', `/api/image-posts/${post.id}/send-facebook-again`, body, headers);
const jobs = () => listJobs(db).filter((j) => j.type === 'imagepost.publish_facebook');
const clearJobs = () => db.run("UPDATE jobs SET status = 'cancelled' WHERE type = 'imagepost.publish_facebook'");

test.before(async () => {
  ensureDataDirs();
  db = openDatabase(paths.db);
  updateOps(db, { paused: { scheduler: true, worker: true } }, 'test');
  settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectFacebook(db);
  post = await addApprovedPost(db);
  setFbState(db, post.id, { photoIds: ['1', '2', '3', '4'], postSent: true, sentAt: FIRST });
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env: { ...process.env, ASM_PORT: String(port), ASM_SHARE_PORT: String(port + 1), ASM_TEST_FB_GRAPH: 'http://127.0.0.1:9' }, stdio: 'ignore' });
  await waitFor(() => fetch(`${base}/api/health`).then((response) => response.ok, () => false));
  cookie = `asm_session=${fs.readFileSync(path.join(paths.data, 'session.key'), 'utf8').trim()}`;
  const page = await (await fetch(`${base}/`, { headers: { Cookie: cookie } })).text();
  token = page.match(/name="csrf-token" content="([^"]+)"/)[1];
});

test.after(async () => {
  try {
    await call('POST', '/api/ops/shutdown');
    await new Promise((r) => setTimeout(r, 1500));
  } finally {
    if (child && child.exitCode === null) child.kill();
    db?.close();
  }
});

test('the post and the list say that send again is possible, and for which send', async () => {
  assert.deepEqual((await call('GET', `/api/image-posts/${post.id}`)).data.facebookSendAgain, { sentAt: FIRST });
  const row = (await call('GET', '/api/image-posts')).data.find((p) => p.id === post.id);
  assert.deepEqual(row.facebookSendAgain, { sentAt: FIRST });
});

test('send again needs the CSRF token, his own session and an explicit confirmation', async () => {
  assert.equal((await again(undefined, { 'X-CSRF-Token': 'wrong' })).status, 403);
  assert.equal((await again(undefined, { Cookie: '' })).status, 401);
  assert.equal((await again(undefined, { Origin: 'https://evil.example' })).status, 403);
  for (const body of [{}, { sentAt: FIRST }, { confirm: false, sentAt: FIRST }, { confirm: 'true', sentAt: FIRST }, { confirm: true }, { confirm: true, sentAt: FIRST, force: true }]) {
    assert.equal((await again(body)).status, 422, JSON.stringify(body));   // this app's "invalid input"
  }
  assert.equal(jobs().length, 0);
});

test('a phone follows the same rule as the other publish routes', () => {
  const route = (name) => phoneBlocked('POST', `/api/image-posts/ip_1/${name}`);
  assert.equal(route('send-facebook-again'), route('publish-facebook'));
});

test('ordinary Publish routes never carry the permission, whatever the request says', async () => {
  clearJobs();
  assert.equal((await call('POST', `/api/image-posts/${post.id}/publish-facebook`, { confirm: true, sendAgain: { sentAt: FIRST } })).status, 422, 'a field the route does not know is refused');
  assert.equal(jobs().filter((j) => j.status === 'queued').length, 0, 'and nothing is queued');
  for (const [route, body] of [['publish-facebook', {}], ['publish-all', {}]]) {
    clearJobs();
    assert.equal((await call('POST', `/api/image-posts/${post.id}/${route}`, body)).status, 202, route);
    const queued = jobs().filter((j) => j.status === 'queued');
    assert.equal(queued.length, 1);
    assert.deepEqual(queued[0].payload, { postId: post.id });
  }
  const blocked = await again();
  assert.equal(blocked.status, 409, 'an ordinary job is waiting: say so, do not drop the permission');
  assert.match(blocked.error.message, /already running/);
  clearJobs();
});

test('one press queues one job; the second press is refused and the offer is withdrawn while it waits', async () => {
  const first = await again();
  assert.equal(first.status, 202);
  assert.deepEqual(first.data.payload.sendAgain, { sentAt: FIRST });
  assert.equal((await again()).status, 409);
  assert.equal(jobs().filter((j) => j.status === 'queued').length, 1);
  assert.equal((await call('GET', `/api/image-posts/${post.id}`)).data.facebookSendAgain, null);
  const ordinary = await call('POST', `/api/image-posts/${post.id}/publish-facebook`);
  assert.equal(ordinary.data.id, first.data.id, 'the same waiting job, not a second send');
  clearJobs();
});

test('a stale confirmation is refused', async () => {
  const res = await again({ confirm: true, sentAt: '2020-01-01T00:00:00.000Z' });
  assert.equal(res.status, 409);
  assert.match(res.error.message, /since you looked/);
  assert.equal(jobs().filter((j) => j.status === 'queued').length, 0);
});
