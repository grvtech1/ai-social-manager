// Polish round (27 Dec): Results reads no settings of its own, so the summary carries the two things it needed from them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';

test('the summary carries the names of his series and the check-in ages', async () => {
  const db = freshDb('api-summary-settings');
  const settings = settingsFor(db);
  const router = createRouter();
  registerGrowth(router, { db, secrets: { has: () => false }, getSettings: () => settings, port: 0 });
  const u = new URL('/api/analytics/summary', 'http://127.0.0.1');
  const route = router.match('GET', u.pathname);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from([]);
  req.headers = {};
  await route.handler(req, res, route.params, u);
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body.data.series, settings.series);
  assert.deepEqual(reply.body.data.checkInHours, settings.analytics.snapshotAgesHours);
  assert.ok(Array.isArray(reply.body.data.posts), 'the summary itself is as it was');
});
