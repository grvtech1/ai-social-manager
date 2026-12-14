// W0.5 Facebook switch: the routes. Status, the preflight, the flip (turning it off needs his confirmation), and the
// eligibility check (reads stored numbers only, never flips). Run through the real router with a fake request.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { createRouter } from '../src/web/http.js';
import { registerFacebookSwitch } from '../src/web/api-fb-switch.js';
import { isFacebookOn } from '../src/publishing/facebook-switch.js';
import { phoneBlocked } from '../src/web/phone.js';

const BASE = '/api/settings/facebook-switch';

function rig() {
  const db = freshDb();
  const router = createRouter();
  registerFacebookSwitch(router, { db });
  const call = async (method, path, body = null) => {
    const m = router.match(method, path);
    assert.ok(m, `${method} ${path} is routed`);
    const req = Readable.from(body === null ? [] : [Buffer.from(JSON.stringify(body))]);
    req.method = method;
    req.headers = {};
    let sent = null;
    const res = { writeHead(status) { this.status = status; }, setHeader() {}, end(text) { sent = text; }, status: 200 };
    try { await m.handler(req, res, m.params, new URL(`http://x${path}`)); } catch (err) { return { status: err.status ?? 500, error: err }; }
    return { status: res.status, body: JSON.parse(sent) };
  };
  return { db, call };
}

test('status: on by default, with nothing skipped', async () => {
  const { call } = rig();
  const r = await call('GET', BASE);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { on: true, offSince: null, skipped: { count: 0, posts: [] } });
});

test('preflight: the counts and the plain sentence', async () => {
  const { call } = rig();
  const r = await call('GET', `${BASE}/preflight`);
  assert.equal(r.body.data.posts, 0);
  assert.match(r.body.data.message, /Nothing is deleted\.$/);
});

test('turning off without confirmation is refused and changes nothing', async () => {
  const { db, call } = rig();
  const r = await call('POST', BASE, { on: false });
  assert.equal(r.status, 409);
  assert.equal(isFacebookOn(db), true);
  const r2 = await call('POST', BASE, { on: false, confirmed: 'yes' });
  assert.equal(r2.status, 409, 'only a real true confirms');
  assert.equal(isFacebookOn(db), true);
});

test('turning off with confirmation flips it; turning on needs no confirmation', async () => {
  const { db, call } = rig();
  const off = await call('POST', BASE, { on: false, confirmed: true });
  assert.equal(off.status, 200);
  assert.equal(off.body.data.on, false);
  assert.ok(off.body.data.offSince);
  assert.equal(isFacebookOn(db), false);
  const on = await call('POST', BASE, { on: true });
  assert.equal(on.body.data.on, true);
  assert.equal(isFacebookOn(db), true);
});

test('a body without a true or false "on" is refused', async () => {
  const { call } = rig();
  assert.equal((await call('POST', BASE, {})).status, 422);
  assert.equal((await call('POST', BASE, { on: 'off' })).status, 422);
  assert.equal((await call('POST', BASE, null)).status, 422);
});

test('status lists posts skipped while Facebook was off', async () => {
  const { db, call } = rig();
  await call('POST', BASE, { on: false, confirmed: true });
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, created_at, updated_at)
          VALUES (?, 'c1', 'facebook', 'v1', 'a1', 'missed', 'publish', ?, ?, ?)`, newId('post'), new Date(Date.now() + 3_600_000).toISOString(), nowIso(), nowIso());
  const r = await call('GET', BASE);
  assert.equal(r.body.data.skipped.count, 1);
  assert.equal(r.body.data.skipped.posts[0].contentId, 'c1');
});

test('eligibility: "Not enough posts yet" and no change to the switch', async () => {
  const { db, call } = rig();
  const r = await call('GET', `${BASE}/eligibility`);
  assert.equal(r.body.data.message, 'Not enough posts yet');
  assert.equal(r.body.data.eligible, null);
  assert.equal(isFacebookOn(db), true);
});

test('from a phone the flip is blocked (laptop only); reading is allowed', () => {
  assert.equal(phoneBlocked('POST', BASE), true);
  assert.equal(phoneBlocked('GET', BASE), false);
});
