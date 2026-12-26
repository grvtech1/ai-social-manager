// Pause, then resume before the scheduler's next look: what the pause parked still goes on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb } from './helpers.js';
import { registerCore } from '../src/web/api-core.js';
import { claimNext, enqueue, fail, getJob } from '../src/jobs/queue.js';
import { getSettings } from '../src/core/settings.js';

function app() {
  const db = freshDb();
  const routes = {};
  const add = (method) => (p, h) => { routes[`${method} ${p}`] = h; };
  registerCore({ get: add('GET'), post: add('POST'), put: add('PUT'), del: add('DELETE') },
    { db, secrets: { has: () => false, get: async () => null }, getSettings: () => getSettings(db), worker: { status: () => ({}) }, log: { info() {}, warn() {} }, shutdown() {} });
  const press = (path, body) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: { 'content-type': 'application/json' } });
    return routes[`POST ${path}`](req, { writeHead() {}, end() {} });
  };
  /** A job that ran into the pause, as the worker leaves it. */
  const parked = (type) => {
    const job = enqueue(db, { type, idempotencyKey: type, priority: 1000 });
    claimNext(db, 'w', 60_000);
    fail(db, job.id, new Error('paused'), { paused: true });
    return () => getJob(db, job.id).status;
  };
  return { press, parked };
}

test('publishing paused and resumed at once: the post and the reply go on', async () => {
  const { press, parked } = app();
  await press('/api/ops/pause', { component: 'publishing', paused: true });
  const [post, reply, paid] = ['publish.post', 'community.send_reply', 'content.script'].map(parked);
  await press('/api/ops/pause', { component: 'publishing', paused: false });
  assert.deepEqual([post(), reply(), paid()], ['queued', 'queued', 'paused'], 'work parked for another reason stays');
});

test('paid work paused and resumed at once goes on', async () => {
  const { press, parked } = app();
  const script = parked('content.script');
  await press('/api/ops/pause', { component: 'paidGeneration', paused: true });
  await press('/api/ops/pause', { component: 'paidGeneration', paused: false });
  assert.equal(script(), 'queued');
});

test('lifting a publishing pause while the emergency stop is on sends nothing', async () => {
  const { press, parked } = app();
  await press('/api/ops/emergency-stop', { on: true });
  const post = parked('publish.post');
  await press('/api/ops/pause', { component: 'publishing', paused: false });
  assert.equal(post(), 'paused');
  await press('/api/ops/emergency-stop', { on: false });
  assert.equal(post(), 'queued');
});

test('lifting the emergency stop while publishing is paused keeps the post parked, a reply too', async () => {
  const { press, parked } = app();
  await press('/api/ops/pause', { component: 'publishing', paused: true });
  await press('/api/ops/emergency-stop', { on: true });
  const [post, reply] = ['publish.post', 'community.send_reply'].map(parked);
  await press('/api/ops/emergency-stop', { on: false });
  assert.deepEqual([post(), reply()], ['paused', 'paused']);
});
