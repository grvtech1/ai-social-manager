// A short internet outage at a publish slot (18 Oct 2026: DNS down 04:30-04:33Z, 104 stuck in "needs reconciliation"
// until he noticed). A failure where nothing reached the platform is tried again while the slot's grace lasts, then
// follows the missed-slot policy; a reconciliation keeps asking for about an hour, and when it finds nothing it
// publishes again within the grace, or marks the post missed, never a dead end.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { lateDecision, nothingOnPlatform, offlineRetryMs, publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { request } from '../src/publishing/http.js';
import { IntegrationError } from '../src/core/errors.js';
import { RECONCILE_MAX_ATTEMPTS } from '../src/jobs/queue.js';

async function scheduledPost(db, settings, platform = 'youtube') {
  saveAccount(db, platform, { status: 'connected' });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: [platform] });
  return { item, postId };
}
const offline = (host) => async () => { throw new IntegrationError(`Network error calling ${host}: ENOTFOUND`, { retryable: true, details: { uncertain: false, notSent: true } }); };
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

test('a network failure that never connected is "not sent"; one after connecting is uncertain for a write', async () => {
  // A port that was just closed: the connection is refused (port 1 would be refused by fetch itself, as a "bad port").
  const closed = http.createServer();
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const port = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  const refused = await request(`http://127.0.0.1:${port}/never`, { method: 'POST', body: '{}' }).catch((e) => e);
  assert.equal(refused.details.notSent, true, refused.message);
  assert.equal(refused.details.uncertain, false, 'nothing connected: a retry cannot duplicate it');
  const lookup = await request('http://publish-check.invalid/x', { method: 'POST', body: '{}', timeoutMs: 15_000 }).catch((e) => e);
  assert.equal(lookup.details.notSent, true, lookup.message);
  const server = http.createServer((req) => req.socket.destroy()); // takes the request, then hangs up: it may have acted
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const cut = await request(`http://127.0.0.1:${server.address().port}/upload`, { method: 'POST', body: '{}' }).catch((e) => e);
    assert.equal(cut.details.uncertain, true, cut.message);
    assert.equal(cut.details.notSent, undefined);
  } finally {
    server.close();
  }
});

test('the missed-slot rule: on time within the grace, later only under "publish within the window"', () => {
  const hold = { publishing: { missedPolicy: 'hold_for_review', missedGraceMinutes: 30, lateWindowHours: 6 } };
  const now = Date.parse('2026-10-18T05:00:00Z');
  assert.equal(lateDecision(hold, '2026-10-18T04:40:00Z', now).publish, true);
  assert.equal(lateDecision(hold, '2026-10-18T04:20:00Z', now).publish, false);
  const window = { publishing: { ...hold.publishing, missedPolicy: 'publish_if_within_window' } };
  assert.equal(lateDecision(window, '2026-10-18T01:00:00Z', now).publish, true, 'within 6 h');
  assert.equal(lateDecision(window, '2026-10-17T20:00:00Z', now).publish, false, 'past the window');
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(offlineRetryMs), [30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
});

test('offline at the slot: the post waits and is tried again soon; past the grace it follows the missed-slot policy', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const { item, postId } = await scheduledPost(db, settings);
  const r = await publishPost({ db, secrets: null, settings, postId, adapters: { youtube: offline('oauth2.googleapis.com') } });
  assert.equal(r.offline, true);
  const post = db.get('SELECT state, last_error FROM posts WHERE id = ?', postId);
  assert.equal(post.state, 'scheduled', 'still on its way, not stuck');
  assert.match(post.last_error, /offline; trying again/);
  assert.equal(db.get('SELECT outcome FROM publish_attempts WHERE post_id = ?', postId).outcome, 'offline');
  const retry = db.get('SELECT run_after, max_attempts FROM jobs WHERE idempotency_key = ?', `publish:${postId}:offline:1`);
  assert.ok(retry, 'a new try is queued');
  const inMs = Date.parse(retry.run_after) - Date.now();
  assert.ok(inMs > 20_000 && inMs <= 31_000, `first retry in about 30 s (${inMs} ms)`);
  assert.equal(getItem(db, item.id).state, 'scheduled', 'the video shows as scheduled again, not uploading');
  // The grace has run out by the time the network is back for good: the policy decides (hold for review).
  db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', ago(45), postId);
  const late = await publishPost({ db, secrets: null, settings, postId, adapters: { youtube: offline('oauth2.googleapis.com') } });
  assert.equal(late.missed, true);
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'missed');
});

test('a write cut off after connecting still goes to reconciliation first, which now keeps asking for about an hour', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const { postId } = await scheduledPost(db, settings, 'instagram');
  const cut = async () => { throw new IntegrationError('Network error calling graph.facebook.com: ECONNRESET', { retryable: true, details: { uncertain: true } }); };
  const r = await publishPost({ db, secrets: null, settings, postId, adapters: { instagram: cut } });
  assert.equal(r.reconciling, true);
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'needs_reconciliation');
  assert.equal(db.get("SELECT max_attempts FROM jobs WHERE type = 'publish.reconcile'").max_attempts, RECONCILE_MAX_ATTEMPTS);
});

test('reconciliation found nothing: published again within the grace, otherwise missed (never a dead end)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const { postId } = await scheduledPost(db, settings, 'youtube');
  db.run("UPDATE posts SET state = 'needs_reconciliation', scheduled_at = ? WHERE id = ?", ago(5), postId);
  const soon = nothingOnPlatform({ db, settings, post: db.get('SELECT * FROM posts WHERE id = ?', postId), why: 'Reconciliation: no matching upload exists on the channel.' });
  assert.equal(soon.resumed, true);
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'scheduled');
  assert.ok(db.get("SELECT 1 AS x FROM jobs WHERE idempotency_key LIKE ?", `publish:${postId}:nothing-found:%`), 'published again straight away');

  db.run("UPDATE posts SET state = 'needs_reconciliation', scheduled_at = ? WHERE id = ?", ago(120), postId);
  const later = nothingOnPlatform({ db, settings, post: db.get('SELECT * FROM posts WHERE id = ?', postId), why: 'Reconciliation: no matching upload exists on the channel.' });
  assert.equal(later.state, 'missed');
  const missed = db.get('SELECT state, recovery_hint FROM posts WHERE id = ?', postId);
  assert.equal(missed.state, 'missed');
  assert.match(missed.recovery_hint, /cannot make a duplicate/);
});
