// W0.4 F3: the routes of the catch-up offers. Handlers are called directly (no server), with a fake request body.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { registerCatchUp } from '../src/web/api-catch-up.js';
import { catchUpOffers } from '../src/publishing/catch-up.js';

async function setup() {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  saveAccount(db, 'youtube', { status: 'connected' });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  // Missed two minutes ago by the real clock: the routes use the real clock, the offer is inside its 12 hours.
  const slot = new Date(Date.now() - 40 * 60_000).toISOString();
  const missed = new Date(Date.now() - 2 * 60_000).toISOString();
  db.run("UPDATE posts SET state = 'missed', scheduled_at = ?, attempts = 1 WHERE id = ?", slot, postId);
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'publish.post'");
  db.run("INSERT INTO publish_attempts (post_id, attempt_no, started_at, finished_at, outcome, error, details_json) VALUES (?, 1, ?, ?, 'missed', 'Missed its slot', ?)", postId, missed, missed, JSON.stringify({ missReason: 'asleep' }));
  const routes = {};
  const router = Object.fromEntries(['get', 'post'].map((m) => [m, (p, h) => { routes[`${m} ${p}`] = h; }]));
  registerCatchUp(router, { db, getSettings: () => settings });
  const call = async (name, params = {}, body = null) => {
    let out = null;
    const req = Readable.from(body === null ? [] : [Buffer.from(JSON.stringify(body))]);
    await routes[name](req, { writeHead() {}, end(b) { out = JSON.parse(b); } }, params);
    return out;
  };
  return { db, settings, item, postId, call };
}

test('GET /api/catch-up lists the open offers, and the video route lists only its own', async () => {
  const s = await setup();
  const all = await s.call('get /api/catch-up');
  assert.equal(all.ok, true);
  assert.equal(all.data.offers.length, 1);
  assert.equal(all.data.offers[0].platform, 'youtube');
  assert.equal((await s.call('get /api/content/:id/catch-up', { id: s.item.id })).data.offers.length, 1);
  assert.equal((await s.call('get /api/content/:id/catch-up', { id: 'content_other' })).data.offers.length, 0);
});

test('POST /api/posts/:id/catch-up queues the post once; the second press is refused', async () => {
  const s = await setup();
  const [offer] = catchUpOffers(s.db, s.settings, Date.now());
  const done = await s.call('post /api/posts/:id/catch-up', { id: s.postId }, { key: offer.key });
  assert.equal(done.ok, true);
  assert.equal(done.data.state, 'scheduled');
  await assert.rejects(s.call('post /api/posts/:id/catch-up', { id: s.postId }, { key: offer.key }), (err) => err.status === 409);
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.post' AND status = 'queued'").n, 1);
});

test('the key must be sent, and must belong to the post in the address', async () => {
  const s = await setup();
  const [offer] = catchUpOffers(s.db, s.settings, Date.now());
  await assert.rejects(s.call('post /api/posts/:id/catch-up', { id: s.postId }, {}), (err) => err.status === 422);
  await assert.rejects(s.call('post /api/posts/:id/catch-up', { id: s.postId }, { key: 42 }), (err) => err.status === 422);
  await assert.rejects(s.call('post /api/posts/:id/catch-up', { id: 'post_other' }, { key: offer.key }), (err) => err.status === 422);
  assert.equal(s.db.get("SELECT state FROM posts WHERE id = ?", s.postId).state, 'missed');
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.post' AND status = 'queued'").n, 0);
});
