// Results (ui=3) lists the weekly reports by week. The plain list is cut at 30 rows of every kind, so daily notes push the weekly ones out:
// GET /api/reports?kind=weekly asks for those alone.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';

async function get(router, url) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match('GET', u.pathname);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  await route.handler({ headers: {} }, res, route.params, u);
  return reply.body.data;
}

test('the weekly reports are listed even when 31 newer daily notes fill the plain list', async () => {
  const db = freshDb('api-reports-weekly');
  const settings = settingsFor(db);
  const add = (id, kind, day) => db.run('INSERT INTO reports (id, kind, period_start, period_end, body_md, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, kind, day, day, '# x', '{}', `${day}T10:00:00.000Z`);
  add('w1', 'weekly', '2026-11-01');
  add('w2', 'weekly', '2026-11-08');
  for (let i = 1; i <= 31; i++) add(`d${i}`, 'daily_brief', `2026-12-${String(i).padStart(2, '0')}`);
  const router = createRouter();
  registerGrowth(router, { db, secrets: { has: () => false }, getSettings: () => settings, port: 0 });
  assert.deepEqual((await get(router, '/api/reports?kind=weekly')).map((r) => r.id), ['w2', 'w1']);
  const all = await get(router, '/api/reports');
  assert.equal(all.length, 30);
  assert.ok(all.every((r) => r.kind === 'daily_brief'), 'without the filter the list is as before');
});
