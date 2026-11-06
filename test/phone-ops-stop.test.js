// The emergency stop and the pauses from a phone: stopping and pausing are safe anywhere, so a paired phone may do them; releasing the stop and
// resuming a pause are a deliberate action at the laptop. The phone gate (phone.js) can only see the path, so the rule for the two ops routes lives
// next to it (phoneOpsRefusal) and the routes ask it for a request that came through the phone (req.viaPhone). The body is read strictly: anything
// that is not clearly "stop" or "pause" counts as a release or a resume.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { registerCore } from '../src/web/api-core.js';
import { enqueue, getJob, claimNext, fail } from '../src/jobs/queue.js';
import { getOps, updateOps } from '../src/core/settings.js';
import * as phone from '../src/web/phone.js';

const quiet = { info() {}, warn() {}, error() {}, child() { return quiet; } };
const RELEASE_TEXT = 'Releasing the stop is only possible on the laptop.';
const RESUME_TEXT = 'Resuming is only possible on the laptop.';
const COMPONENTS = ['worker', 'scheduler', 'paidGeneration', 'publishing'];

/** The two routes with a request that came through the phone (viaPhone) or the laptop. */
function rig() {
  const db = freshDb();
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  registerCore(router, { db, secrets: null, getSettings: () => settingsFor(db), worker: { status: () => ({}) }, log: quiet });
  const call = async (route, raw, { viaPhone }) => {
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const req = Object.assign(Readable.from([Buffer.from(text)]), { viaPhone });
    let out = null;
    const res = { writeHead(status) { this.status = status; }, end(b) { out = JSON.parse(b); } };
    try {
      await routes[route](req, res, {});
    } catch (error) {
      return { error };
    }
    return { data: out.data };
  };
  return {
    db,
    stop: (body, viaPhone) => call('post /api/ops/emergency-stop', body, { viaPhone }),
    pause: (body, viaPhone) => call('post /api/ops/pause', body, { viaPhone }),
  };
}

/** A publish job the emergency stop parked: releasing the stop must not touch it from a phone. */
function parkedPublish(db) {
  const job = enqueue(db, { type: 'publish.post', payload: { postId: 'p1' }, maxAttempts: 1 });
  claimNext(db, 'w', 60_000);
  fail(db, job.id, Object.assign(new Error('Emergency stop is ON'), { paused: true }), { paused: true });
  return job.id;
}

const auditOf = (db, action) => db.all('SELECT actor, action, target, details_json FROM audit_log WHERE action = ? ORDER BY id', action);
const laptopOnly = (text) => (err) => err.code === 'laptop_only' && err.status === 403 && err.message === text;

// ---------- the rule itself ----------

test('phoneOpsRefusal: only a body that clearly stops or pauses passes; everything else is a release or a resume', () => {
  const rule = (p, b) => phone.phoneOpsRefusal(p, b);
  const STOP = '/api/ops/emergency-stop';
  const PAUSE = '/api/ops/pause';
  assert.equal(rule(STOP, { on: true }), null);
  for (const component of COMPONENTS) assert.equal(rule(PAUSE, { component, paused: true }), null, component);
  assert.equal(rule(PAUSE, { component: 'bogus', paused: true }), null, 'an unknown component reaches the route, which says so');

  const notAStop = [{ on: false }, {}, { on: 'false' }, { on: 'true' }, { on: 0 }, { on: 1 }, { on: 'off' }, { on: 'on' }, { on: null }, { on: [] }, { on: [true] }, { on: [false] }, { on: {} }, { on: 'TRUE' },
    { on: true, extra: 1 }, { off: true }, [], [{ on: true }], null, 'on', true, 7, JSON.parse('{"on":true,"__proto__":{"x":1}}'), JSON.parse('{"on":false,"constructor":{"prototype":{"on":true}}}')];
  for (const body of notAStop) assert.equal(rule(STOP, body), RELEASE_TEXT, JSON.stringify(body));

  const notAPause = [{ component: 'publishing', paused: false }, { component: 'publishing' }, { component: 'publishing', paused: 'false' }, { component: 'publishing', paused: 'true' },
    { component: 'publishing', paused: 0 }, { component: 'publishing', paused: 1 }, { component: 'publishing', paused: 'off' }, { component: 'publishing', paused: null }, { component: 'publishing', paused: [] },
    { component: 'publishing', paused: [true] }, { component: 'publishing', paused: true, extra: 1 }, { paused: true }, { component: ['publishing'], paused: true }, { component: 5, paused: true },
    {}, [], null, 'pause', JSON.parse('{"component":"publishing","paused":true,"__proto__":{"x":1}}')];
  for (const body of notAPause) assert.equal(rule(PAUSE, body), RESUME_TEXT, JSON.stringify(body));

  for (const p of ['/api/ops/backup', '/api/ops', '/api/settings', '/api/ops/emergency-stop/x']) assert.equal(rule(p, { on: false }), null, `${p} is not this rule's business`);
});

// ---------- the routes, from the phone ----------

test('phone: stopping all publishing is allowed', async () => {
  const { db, stop } = rig();
  const r = await stop({ on: true }, true);
  assert.equal(r.data.emergencyStop, true);
  assert.equal(getOps(db).emergencyStop, true);
});

test('phone: releasing the stop is refused (403, plain words) and changes nothing, in every body shape', async () => {
  const { db, stop } = rig();
  updateOps(db, { emergencyStop: true });
  const jobId = parkedPublish(db);
  const changesBefore = auditOf(db, 'ops.update').length;
  let refused = 0;
  for (const body of [{ on: false }, {}, { on: 'false' }, { on: 0 }, { on: 'off' }, { on: null }, { on: [] }, { on: [false] }, { on: true, extra: 1 }, [], null, '"x"', 'not json at all']) {
    const r = await stop(body, true);
    if (body === 'not json at all') {
      assert.equal(r.error.code, 'bad_json', 'a body that is not JSON is refused as before');
      continue;
    }
    assert.ok(r.error, JSON.stringify(body));
    assert.ok(laptopOnly(RELEASE_TEXT)(r.error), `${JSON.stringify(body)}: ${r.error.message}`);
    refused += 1;
  }
  assert.equal(getOps(db).emergencyStop, true, 'still stopped');
  assert.equal(getJob(db, jobId).status, 'paused', 'the parked publish stays parked');
  assert.equal(auditOf(db, 'ops.update').length, changesBefore, 'nothing was recorded as changed');
  const rows = auditOf(db, 'phone.refused');
  assert.equal(rows.length, refused, 'every refused attempt is on record');
  for (const row of rows) assert.deepEqual([row.actor, row.target, row.details_json], ['phone', '/api/ops/emergency-stop', null], 'the route is recorded, the body is not');
});

test('phone: pausing a part is allowed, resuming it is refused in every body shape', async () => {
  const { db, pause } = rig();
  for (const component of COMPONENTS) {
    const r = await pause({ component, paused: true }, true);
    assert.equal(r.data.paused[component], true, component);
  }
  for (const body of [{ component: 'publishing', paused: false }, { component: 'publishing' }, { component: 'worker', paused: 'false' }, { component: 'worker', paused: 0 }, { component: 'scheduler', paused: 'off' },
    { component: 'scheduler', paused: null }, { component: 'paidGeneration', paused: [] }, { component: 'paidGeneration', paused: [false] }, { component: 'worker', paused: true, extra: 1 }, {}, [], null]) {
    const r = await pause(body, true);
    assert.ok(laptopOnly(RESUME_TEXT)(r.error), `${JSON.stringify(body)}: ${r.error?.message}`);
  }
  assert.deepEqual(getOps(db).paused, { worker: true, scheduler: true, paidGeneration: true, publishing: true }, 'all four are still paused');
  const rows = auditOf(db, 'phone.refused');
  assert.equal(rows.length, 12);
  for (const row of rows) assert.deepEqual([row.actor, row.target, row.details_json], ['phone', '/api/ops/pause', null]);
});

test('the audit log says who changed the stop and the pauses: the phone or the laptop (not "user")', async () => {
  const { db, stop, pause } = rig();
  await stop({ on: true }, true);
  await pause({ component: 'worker', paused: true }, true);
  await stop({ on: false }, false);
  await pause({ component: 'worker', paused: false }, false);
  await stop({ on: true }, undefined);
  assert.deepEqual(auditOf(db, 'ops.update').map((r) => r.actor), ['phone', 'phone', 'laptop', 'laptop', 'laptop']);
  assert.equal(auditOf(db, 'phone.refused').length, 0, 'allowed requests are not refusals');
});

test('phone: an unknown part is still "Unknown component", not a laptop-only message', async () => {
  const { pause } = rig();
  const r = await pause({ component: 'bogus', paused: true }, true);
  assert.equal(r.error.code, 'validation_failed');
  assert.equal(r.error.message, 'Unknown component');
});

// ---------- the laptop is unchanged ----------

test('laptop: the stop and the pauses work both ways as before (release resumes the parked publish)', async () => {
  const { db, stop, pause } = rig();
  assert.equal((await stop({ on: true }, false)).data.emergencyStop, true);
  const jobId = parkedPublish(db);
  assert.equal((await stop({ on: false }, false)).data.emergencyStop, false);
  assert.equal(getJob(db, jobId).status, 'queued', 'released: the parked publish runs again');
  assert.equal((await pause({ component: 'publishing', paused: true }, false)).data.paused.publishing, true);
  assert.equal((await pause({ component: 'publishing', paused: false }, false)).data.paused.publishing, false);
});

test('laptop: the old loose reading of the body is unchanged (an empty body still releases; no viaPhone means the laptop)', async () => {
  const { db, stop, pause } = rig();
  updateOps(db, { emergencyStop: true, paused: { worker: true } });
  assert.equal((await stop({}, undefined)).data.emergencyStop, false);
  assert.equal((await pause({ component: 'worker' }, undefined)).data.paused.worker, false);
});
