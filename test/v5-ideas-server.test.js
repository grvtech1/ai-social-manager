// GET /api/topics/strong: the count Home shows beside "See today's stories". One cheap query: candidate, scored Strong, on the channel's subject,
// not past its date. It must answer the same stories the Ideas board calls Strong.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { freshDb } from './helpers.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { STRONG } from '../public/v5/features/ideas/score.model.js';

async function serve(t, db) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => ({}), secrets: {} });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { return fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  return async () => (await (await fetch(`http://127.0.0.1:${server.address().port}/api/topics/strong`)).json()).data;
}

function insert(db, id, { score = 0.9, status = 'candidate', lane = 'ai_use', expires = null, title = `Story ${id}` } = {}) {
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, demand_json, origin, expires_at, created_at, updated_at)
     VALUES (?, ?, 'news', 'time_sensitive', ?, ?, ?, 'research', ?, ?, ?)`,
    id, title, status, score, lane ? JSON.stringify({ fit: { lane } }) : '{}', expires, new Date().toISOString(), new Date().toISOString()
  );
}

test('counts only the strong candidate stories on his subjects that are still in date', async (t) => {
  const db = freshDb('strong');
  insert(db, 'a');
  insert(db, 'b', { score: STRONG, lane: null, title: 'Parrot AI app reads menus' }); // from before the lane was stored: worked out on read
  insert(db, 'h', { lane: null, title: 'Garden hose sale this week' }); // the same way, and this one is off his subjects
  insert(db, 'c', { score: STRONG - 0.01 });
  insert(db, 'd', { status: 'dismissed' });
  insert(db, 'e', { lane: 'off' });
  insert(db, 'f', { expires: '2001-01-01T00:00:00.000Z' });
  insert(db, 'g', { expires: '2101-01-01T00:00:00.000Z' });
  const ask = await serve(t, db);
  const { strong, ids } = await ask();
  assert.equal(strong, 3);
  assert.deepEqual([...ids].sort(), ['a', 'b', 'g']);
});

test('the count stays under 5 ms with 3000 topics', async () => {
  const db = freshDb('strong-many');
  for (let i = 0; i < 3000; i += 1) insert(db, `m${i}`, { score: (i % 100) / 100 });
  const { strongCount } = await import('../src/web/api-content.js');
  strongCount(db); // the first run prepares the statement
  const times = [];
  for (let i = 0; i < 9; i += 1) {
    const from = performance.now();
    assert.ok(strongCount(db) > 0);
    times.push(performance.now() - from);
  }
  // the quickest run is the query's own cost: the others also count whatever else the laptop was doing
  const [quickest, , , , median] = times.sort((a, b) => a - b);
  console.log(`# strong count over 3000 topics: quickest ${quickest.toFixed(2)} ms, median of 9 ${median.toFixed(2)} ms`);
  assert.ok(quickest < 5, `${quickest} ms`);
});
