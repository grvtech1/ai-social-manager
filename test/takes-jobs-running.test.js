// GET /api/content/:id/takes names, for each step, the job that is running now (it holds the sound), not only the newest one queued behind it.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { enqueue } from '../src/jobs/queue.js';

async function get(router, url) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match('GET', u.pathname);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  try { await route.handler(Readable.from([]), res, route.params, u); } catch (err) { fail(res, err); }
  return reply;
}

test('an older transcription that is running is the one named, not the newer one waiting behind it', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: 'Jobs', series: 'ai-in-30', pillar: 'news' });
  addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'test' });
  const router = createRouter();
  registerTakes(router, { db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings });
  const first = enqueue(db, { type: 'takes.transcribe', payload: { contentId: item.id, chain: true }, idempotencyKey: 'a', allowRepeat: true, maxAttempts: 1 });
  db.run("UPDATE jobs SET status = 'running', created_at = '2026-12-25T10:00:00.000Z' WHERE id = ?", first.id);
  const second = enqueue(db, { type: 'takes.transcribe', payload: { contentId: item.id, chain: true }, idempotencyKey: 'b', allowRepeat: true, maxAttempts: 1 });
  db.run("UPDATE jobs SET created_at = '2026-12-25T10:01:00.000Z' WHERE id = ?", second.id);
  const reply = await get(router, `/api/content/${item.id}/takes`);
  assert.equal(reply.body.data.jobs.transcribe.status, 'running');
});
