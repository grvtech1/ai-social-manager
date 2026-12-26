// A YouTube post whose check failed (the laptop offline at that hour) is asked about again until it is known.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyOutcome, schedulePublishing, verifyScheduledPost } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';
import { createScheduler } from '../src/jobs/scheduler.js';
import { RECONCILE_MAX_ATTEMPTS } from '../src/jobs/queue.js';
import { updateOps } from '../src/core/settings.js';

const quiet = { info() {}, warn() {}, error() {} };
const secrets = { has: () => false, get: async () => null, setJson: async () => {}, getJson: async (k) => (k === 'youtube_tokens' ? { refresh_token: 'r', access_token: 'a', expires_at: Date.now() + 3_600_000 } : null) };
const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();

/** A YouTube post that is on the platform and still being processed, as applyOutcome leaves it. */
async function processing() {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube'] } });
  saveAccount(db, 'youtube', { status: 'connected', scopes: [YOUTUBE_SCOPES.upload], account_id: 'UC_x', account_name: 'Channel' });
  const item = createContentItem(db, { title: 'Ask again', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [id] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'publish.post'");
  db.run("UPDATE posts SET state = 'uploading', remote_id = 'yt1', scheduled_at = ? WHERE id = ?", minutesAgo(60), id);
  applyOutcome(db, settings, db.get('SELECT * FROM posts WHERE id = ?', id), version.package, 'processing_remote', { note: 'processing' });
  updateOps(db, { paused: { worker: true } }, 'test');
  const tick = () => createScheduler({ db, getSettings: () => settingsFor(db), log: quiet }).tick();
  const checks = () => db.all("SELECT status, max_attempts FROM jobs WHERE type = 'publish.verify' ORDER BY created_at, rowid");
  return { db, settings, id, tick, checks };
}

test('the check after an upload has as many tries as a reconciliation', async () => {
  const w = await processing();
  assert.deepEqual(w.checks().map((j) => [j.status, j.max_attempts]), [['queued', RECONCILE_MAX_ATTEMPTS]]);
});

test('a check that gave up is asked again after half an hour, never twice at once, and the post gets its numbers', async (t) => {
  const w = await processing();
  w.tick();
  assert.equal(w.checks().length, 1, 'one is still waiting');
  w.db.run("UPDATE jobs SET status = 'failed', created_at = ? WHERE type = 'publish.verify'", minutesAgo(10));
  w.tick();
  assert.equal(w.checks().length, 1, 'too soon after the last one');
  w.db.run("UPDATE jobs SET created_at = ? WHERE type = 'publish.verify'", minutesAgo(31));
  w.tick();
  w.tick();
  assert.deepEqual(w.checks().map((j) => j.status), ['failed', 'queued']);

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ items: [{ status: { uploadStatus: 'processed', privacyStatus: 'public' }, snippet: { title: 'x', publishedAt: minutesAgo(50) } }] }), { status: 200 }));
  assert.equal((await verifyScheduledPost({ db: w.db, secrets, settings: w.settings, postId: w.id })).state, 'published');
  assert.ok(w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'analytics.collect'").n > 0, 'its numbers are planned');
});

test('a time still ahead is left alone, and after a day the app asks only once a day', async () => {
  const w = await processing();
  w.db.run("UPDATE jobs SET status = 'failed', created_at = ? WHERE type = 'publish.verify'", minutesAgo(120));
  w.db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', new Date(Date.now() + 3600_000).toISOString(), w.id);
  w.tick();
  assert.equal(w.checks().length, 1);
  w.db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', minutesAgo(48 * 60), w.id);
  w.tick();
  assert.equal(w.checks().length, 1, 'asked two hours ago is enough for an old post');
  w.db.run("UPDATE jobs SET created_at = ? WHERE type = 'publish.verify'", minutesAgo(25 * 60));
  w.tick();
  assert.equal(w.checks().length, 2);
});
