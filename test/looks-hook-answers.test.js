// Fix pass (20 Dec 2026): the hook answers (which line answers a hook, is its figure backed) are read from the sources, which costs
// time on a large source. looksView computes them only when asked (`hookAnswers`), and GET /looks only for ?hooks=answers (the Script
// screen); the Make page and every write path read the lines without them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerLooks } from '../src/web/api-looks.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { looksView } from '../src/looks/service.js';
import { newId, nowIso } from '../src/core/util.js';
import { seedItem, quiet } from './p1b-fixtures.js';

function setup() {
  const db = freshDb('looks-hook-answers');
  const settings = settingsFor(db);
  const { item } = seedItem(db, settings);
  db.run(`INSERT INTO sources (id, name, kind, url, publisher, trust_tier, created_at) VALUES ('src_x', 'Blog', 'rss', 'https://blog.example/rss/', 'Blog', 'primary', ?)`, nowIso());
  const evId = newId('ev');
  db.run(`INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, trust_tier, status, claims_json)
    VALUES (?, 'src_x', 'https://blog.example/a', 'Blog', 'Agents explained', 'AI agents do work for you.', ?, ?, 'primary', 'active', '[]')`, evId, nowIso(), nowIso());
  const base = currentVersion(db, item.id).package;
  const sources = [{ id: 's1', url: 'https://blog.example/a', publisher: 'Blog', title: 'Agents explained', publishedAt: null, retrievedAt: null, evidenceId: evId, verifiedAt: null }];
  addVersion(db, item.id, { ...base, sources }, { createdBy: 'test', note: 'with a source' });
  const sql = [];
  const watched = new Proxy(db, { get: (target, key) => (typeof target[key] === 'function' ? (query, ...rest) => { sql.push(String(query)); return target[key](query, ...rest); } : target[key]) });
  return { db, watched, settings, item, sql, ctx: { db: watched, settings, dataDir: process.cwd() } };
}
const evidenceReads = (sql) => sql.filter((q) => /FROM evidence\b/i.test(q)).length;

test('looksView without hookAnswers reads no evidence and leaves answer and supported out of the hooks', () => {
  const f = setup();
  const view = looksView(f.ctx, f.item.id, { canWrite: true });
  assert.equal(evidenceReads(f.sql), 0);
  assert.equal(view.hooks.length, 3);
  for (const h of view.hooks) {
    assert.deepEqual(Object.keys(h).sort(), ['checksPassed', 'checksTotal', 'chosen', 'index', 'overTime', 'rationale', 'text']);
  }
});

test('looksView with hookAnswers reads the sources and gives answer, supported and why for each hook', () => {
  const f = setup();
  const view = looksView(f.ctx, f.item.id, { canWrite: true, hookAnswers: true });
  assert.ok(evidenceReads(f.sql) > 0);
  for (const h of view.hooks) {
    assert.equal(typeof h.supported, 'boolean');
    assert.ok(h.why === null || ['no_answer', 'figure_unsupported'].includes(h.why));
    assert.equal(h.supported, h.why === null);
    assert.ok(h.answer === null || typeof h.answer === 'string');
  }
});

async function get(f, query) {
  const router = createRouter();
  registerLooks(router, { db: f.db, getSettings: () => f.settings, log: quiet });
  const u = new URL(`/api/content/${f.item.id}/looks${query}`, 'http://127.0.0.1');
  const route = router.match('GET', u.pathname);
  const reply = {};
  const req = Readable.from([]);
  req.viaPhone = false;
  await route.handler(req, { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } }, route.params, u);
  return reply.body.data;
}

test('GET /looks answers the hooks without answers by default and with them for ?hooks=answers', async () => {
  const f = setup();
  assert.ok((await get(f, '')).hooks.every((h) => !('supported' in h) && !('answer' in h)));
  assert.ok((await get(f, '?hooks=answers')).hooks.every((h) => typeof h.supported === 'boolean' && 'why' in h));
  assert.ok((await get(f, '?hooks=other')).hooks.every((h) => !('supported' in h)));
});

test('looksView with hookAnswers names the checks a hook misses, as many as it did not pass', () => {
  const f = setup();
  const view = looksView(f.ctx, f.item.id, { canWrite: true, hookAnswers: true });
  for (const h of view.hooks) {
    assert.equal(h.misses.length, h.checksTotal - h.checksPassed);
    assert.ok(h.misses.every((id) => id.startsWith('hook.')), h.misses.join());
  }
  assert.ok(view.hooks.some((h) => h.misses.length > 0), 'the long hook of this fixture misses at least its length');
});
