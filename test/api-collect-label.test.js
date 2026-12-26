// "Ask the platform" from the numbers-due slip says which check-in it answers, so what comes back closes that check-in, as typed numbers do.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';

test('collect takes the check-in it answers; without one it stays manual; anything else is refused', async () => {
  const db = freshDb('api-collect-label');
  const settings = settingsFor(db);
  const router = createRouter();
  registerGrowth(router, { db, secrets: { has: () => false }, getSettings: () => settings, port: 0 });
  const post = async (id, body) => {
    const u = new URL(`/api/posts/${id}/collect`, 'http://127.0.0.1');
    const route = router.match('POST', u.pathname);
    const reply = {};
    const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    req.headers = {};
    try { await route.handler(req, res, route.params, u); } catch (err) { fail(res, err); }
    return reply;
  };
  const payload = (id) => JSON.parse(db.get('SELECT payload_json FROM jobs WHERE id = ?', id).payload_json);
  const asked = await post('p1', { label: '72h' });
  assert.deepEqual(payload(asked.body.data.id), { postId: 'p1', label: '72h' });
  assert.deepEqual(payload((await post('p2')).body.data.id), { postId: 'p2', label: 'manual' });
  for (const label of ['72', 'week', 7, '99999h']) assert.equal((await post('p3', { label })).status, 422, String(label));
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE payload_json LIKE '%p3%'").n, 0);
});
