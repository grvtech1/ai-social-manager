// C6 / Item 2: GET /api/topics must compute channelFit on read for topics that have no
// demand.fit.lane in the DB (e.g. topics created before a research run, or migrated rows).
// RED written first — will fail until api-content.js applies channelFit on read.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { nowIso } from '../src/core/util.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';

async function serve(t, db, settings) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: {} });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path) => {
    const res = await fetch(`${base}${path}`);
    const json = await res.json().catch(() => null);
    return { status: res.status, data: json?.data };
  };
  return call;
}

function insertTopic(db, id, { title, demandJson = '{}', evidenceId = null } = {}) {
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, score_breakdown_json, demand_json, label, evidence_ids_json, origin, created_at, updated_at)
     VALUES (?, ?, 'news', 'evergreen', 'candidate', 0.7, '{}', ?, 'editorial_recommendation', ?, 'research', ?, ?)`,
    id, title, demandJson, evidenceId ? JSON.stringify([evidenceId]) : '[]', nowIso(), nowIso()
  );
}

function insertEvidence(db, id, { publisher, title } = {}) {
  db.run(
    `INSERT INTO evidence (id, publisher, title, url, published_at, retrieved_at, trust_tier, is_vendor, confidence, status, claims_json)
     VALUES (?, ?, ?, 'https://example.com/' || ?, ?, ?, 'reputable', 0, 'high', 'active', '[]')`,
    id, publisher, title ?? publisher + ' story', id,
    nowIso(), nowIso()
  );
}

test('a topic without demand.fit.lane gets its lane computed from channelFit on GET /api/topics', async (t) => {
  const db = freshDb('topics-lane-on-read');
  const settings = settingsFor(db);
  // This title is a clear ai_trick topic; channelFit should not classify it as 'off'
  insertEvidence(db, 'ev1', { publisher: 'The Verge' });
  insertTopic(db, 'top1', {
    title: 'How to use Gemini to summarise emails faster',
    demandJson: JSON.stringify({}),  // no demand.fit.lane
    evidenceId: 'ev1',
  });

  const call = await serve(t, db, settings);
  const { status, data } = await call('/api/topics?status=candidate');
  assert.equal(status, 200);
  const topic = data.find((t) => t.id === 'top1');
  assert.ok(topic, 'topic appears in the list');
  // After the fix, demand.fit.lane is computed on read and present in the response
  assert.ok(topic.demand?.fit?.lane, `demand.fit.lane should be set on read; got demand=${JSON.stringify(topic.demand?.fit)}`);
  assert.notEqual(topic.demand.fit.lane, 'off', 'an AI-use topic should not be classified as off');
  db.close();
});

test('a topic whose channelFit returns off is excluded from the default list (no ?all=1)', async (t) => {
  const db = freshDb('topics-lane-off');
  const settings = settingsFor(db);
  // A sports/non-AI title that channelFit should classify as 'off'
  insertEvidence(db, 'ev2', { publisher: 'ESPN' });
  insertTopic(db, 'top2', {
    title: 'IPL 2027 auction results: full list of sold players',
    demandJson: JSON.stringify({}),  // no demand.fit.lane stored
    evidenceId: 'ev2',
  });
  // Also add an AI topic so the list is not empty
  insertEvidence(db, 'ev3', { publisher: 'The Verge' });
  insertTopic(db, 'top3', { title: 'ChatGPT can now search the web in real time', demandJson: JSON.stringify({}), evidenceId: 'ev3' });

  const call = await serve(t, db, settings);
  const { data } = await call('/api/topics?status=candidate');
  const ids = data.map((t) => t.id);
  assert.ok(!ids.includes('top2'), 'off-channel topic is filtered from the default view');
  assert.ok(ids.includes('top3'), 'AI topic is in the default view');
  db.close();
});

test('?all=1 shows off-channel topics too', async (t) => {
  const db = freshDb('topics-lane-all');
  const settings = settingsFor(db);
  insertEvidence(db, 'ev4', { publisher: 'ESPN' });
  insertTopic(db, 'top4', { title: 'IPL 2027 auction results: full list of sold players', demandJson: JSON.stringify({}), evidenceId: 'ev4' });

  const call = await serve(t, db, settings);
  const { data } = await call('/api/topics?status=candidate&all=1');
  const ids = data.map((t) => t.id);
  assert.ok(ids.includes('top4'), 'off-channel topic appears with ?all=1');
  db.close();
});
