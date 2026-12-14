// W0.4 F3: catch-up is an OFFER, never an action. A missed slot is offered back to him only while it is safe, and it is
// published only on his click on that slot. Every time below is a fixed fake clock: `now` is always passed in, never read.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing, recordManualPost } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { CATCH_UP_WINDOW_MS, catchUpOffers, offerKey, useCatchUpOffer } from '../src/publishing/catch-up.js';
import { createScheduler } from '../src/jobs/scheduler.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const SLOT = Date.UTC(2026, 10, 12, 14, 30, 48);
const MISSED = Date.UTC(2026, 10, 12, 15, 2, 35);
const iso = (ms) => new Date(ms).toISOString();

async function world({ platforms = ['youtube'], enabled = ['youtube', 'instagram', 'facebook'] } = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: enabled } });
  for (const p of platforms) saveAccount(db, p, { status: 'connected' });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const postIds = schedulePublishing(db, settings, item.id, { platforms });
  // The slot passed with the app busy: the publish job ran late and wrote a missed attempt. No publish call was sent.
  for (const id of postIds) {
    db.run("UPDATE posts SET state = 'missed', scheduled_at = ?, attempts = 1 WHERE id = ?", iso(SLOT), id);
    db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?", id);
    addAttempt(db, id, 1, 'missed', MISSED - 100, MISSED, { missReason: 'worker_busy' });
  }
  return { db, settings, item, postIds, post: postIds[0] };
}

function addAttempt(db, postId, no, outcome, startedMs, finishedMs, details = null) {
  db.run('INSERT INTO publish_attempts (post_id, attempt_no, started_at, finished_at, outcome, error, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
    postId, no, iso(startedMs), finishedMs === null ? null : iso(finishedMs), outcome, outcome === 'missed' ? 'Missed its slot' : null, details ? JSON.stringify(details) : null);
}
const approvalOf = (db, postId) => db.get('SELECT approval_id FROM posts WHERE id = ?', postId).approval_id;
const publishJobs = (db, postId) => db.all("SELECT * FROM jobs WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ? AND status IN ('queued', 'running')", postId);

test('offers a missed post inside 12 h, with a key made from the post and the miss time', async () => {
  const w = await world();
  const offers = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].key, `${w.post}@${iso(MISSED)}`);
  assert.equal(offers[0].key, offerKey(w.post, iso(MISSED)));
  assert.equal(offers[0].postId, w.post);
  assert.equal(offers[0].platform, 'youtube');
  assert.equal(offers[0].expiresAt, iso(MISSED + CATCH_UP_WINDOW_MS));
  assert.equal(offers[0].reasonCode, 'worker_busy');
  assert.match(offers[0].because, /busy with another job/);
  assert.equal(CATCH_UP_WINDOW_MS, 12 * HOUR);
});

test('no offer after 12 h, one up to the last second, none before the miss', async () => {
  const w = await world();
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 12 * HOUR + MIN).length, 0);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 12 * HOUR - 1000).length, 1);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED - 1000).length, 0, 'not missed yet at that time');
});

test('no offer when a later attempt exists (held, failed, published, uncertain)', async () => {
  for (const outcome of ['held', 'failed', 'published', 'uncertain', 'processing_remote', 'offline']) {
    const w = await world();
    addAttempt(w.db, w.post, 2, outcome, MISSED + 5 * MIN, MISSED + 6 * MIN);
    assert.equal(catchUpOffers(w.db, w.settings, MISSED + 40 * MIN).length, 0, outcome);
  }
});

test('an attempt that only starts after "now" does not count yet (a replay of the past)', async () => {
  const w = await world();
  addAttempt(w.db, w.post, 2, 'published', MISSED + 5 * MIN, MISSED + 6 * MIN);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 2 * MIN, { replay: true }).length, 1);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 7 * MIN, { replay: true }).length, 0);
});

test('no offer when a publish call was sent (an upload session with a media id, a finish call, a video id)', async () => {
  for (const session of [{ mediaId: 'm1' }, { finishSent: true }, { finished: true }, { videoId: 'v1' }]) {
    const w = await world();
    w.db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify(session), w.post);
    assert.equal(catchUpOffers(w.db, w.settings, MISSED + 40 * MIN).length, 0, JSON.stringify(session));
  }
  const w = await world();
  w.db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ containerId: 'c1', uploaded: true }), w.post);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 40 * MIN).length, 1, 'a container that was never published is not a publish call');
  w.db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', '{not json', w.post);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 40 * MIN).length, 0, 'a saved record that cannot be read: nothing is offered');
});

test('publish sent with no answer: the post waits for reconciliation and is not offered', async () => {
  const w = await world();
  addAttempt(w.db, w.post, 2, 'uncertain', MISSED + MIN, MISSED + 2 * MIN);
  w.db.run("UPDATE posts SET state = 'needs_reconciliation' WHERE id = ?", w.post);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 40 * MIN).length, 0);
});

test('a revoked approval is not offered, one revoked only after "now" still is (time travel)', async () => {
  const w = await world();
  w.db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'sources changed before publishing' WHERE id = ?", iso(MISSED + 3 * HOUR), approvalOf(w.db, w.post));
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 4 * HOUR).length, 0, 'revoked since the miss');
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + HOUR, { replay: true }).length, 1, 'not yet revoked at that time');
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + HOUR).length, 0, 'live: the approval is revoked today');
});

test('an approval that is no longer the active one is not offered', async () => {
  const w = await world();
  w.db.run(`INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, acknowledged_json, created_at)
    SELECT 'apr_newer', content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, acknowledged_json, ? FROM approvals WHERE id = ?`, iso(Date.now() + 5000), approvalOf(w.db, w.post));
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + HOUR).length, 0);
});

test('a missed slot later published gives no offer, also one he posted by hand', async () => {
  const w = await world();
  w.db.run("UPDATE posts SET state = 'published', remote_id = 'v1', published_at = ? WHERE id = ?", iso(MISSED + 20 * MIN), w.post);
  addAttempt(w.db, w.post, 2, 'published', MISSED + 19 * MIN, MISSED + 20 * MIN);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + HOUR).length, 0);

  const hand = await world();
  // He recorded the post by hand: the same row becomes published, and no attempt is written.
  hand.db.run("UPDATE posts SET state = 'published', mode = 'manual', published_at = ? WHERE id = ?", iso(MISSED + 30 * MIN), hand.post);
  assert.equal(catchUpOffers(hand.db, hand.settings, MISSED + HOUR).length, 0, 'live');
  assert.equal(catchUpOffers(hand.db, hand.settings, MISSED + HOUR, { replay: true }).length, 0, 'replay, after he posted it');
  assert.equal(catchUpOffers(hand.db, hand.settings, MISSED + 10 * MIN, { replay: true }).length, 1, 'replay, before he posted it');
});

test('recordManualPost really leaves a missed row published, so the rule above is the real case', async () => {
  const w = await world();
  const row = recordManualPost(w.db, w.item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/abcdefghijk' });
  assert.equal(row.state, 'published');
  assert.equal(catchUpOffers(w.db, w.settings, Date.now()).length, 0);
});

test('another post of the video already on the platform: not offered', async () => {
  const w = await world();
  w.db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at)
    SELECT 'post_other', content_id, platform, 'ver_other', approval_id, 'published', 'manual', created_at, updated_at FROM posts WHERE id = ?`, w.post);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + HOUR).length, 0);
});

test('a platform that is switched off is not offered; on again within 12 h it is, 13 h later it is not', async () => {
  const w = await world({ platforms: ['facebook'], enabled: ['youtube', 'instagram', 'facebook'] });
  const off = { ...w.settings, publishing: { ...w.settings.publishing, platforms: ['youtube', 'instagram'] } };
  assert.equal(catchUpOffers(w.db, off, MISSED + MIN).length, 0, 'switched off: nothing is offered');
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 11 * HOUR).length, 1, 'switched on again inside 12 h: offered again, nothing was published');
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 13 * HOUR).length, 0, 'switched on 13 h later: too late');
  assert.equal(publishJobs(w.db, w.post).length, 0, 'and not one publish job exists');
});

test('a scheduler tick never queues a publish for a missed post', async () => {
  const w = await world();
  const quiet = { info() {}, warn() {}, error() {} };
  const scheduler = createScheduler({ db: w.db, getSettings: () => w.settings, log: quiet });
  scheduler.tick();
  scheduler.tick();
  assert.equal(publishJobs(w.db, w.post).length, 0);
  assert.equal(w.db.get('SELECT state FROM posts WHERE id = ?', w.post).state, 'missed');
});

test('the offer is kept in its own table and the same miss reuses the same key', async () => {
  const w = await world();
  const first = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  const again = catchUpOffers(w.db, w.settings, MISSED + 2 * HOUR);
  assert.equal(again[0].key, first[0].key);
  const rows = w.db.all('SELECT * FROM catch_up_offers');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].offer_key, first[0].key);
  assert.equal(rows[0].created_at, iso(MISSED + 40 * MIN), 'the first time it was offered stays');
  assert.equal(rows[0].used_at, null);
});

test('a click publishes once: the second click on the same offer is refused', async () => {
  const w = await world();
  const [offer] = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  const post = useCatchUpOffer(w.db, w.settings, { key: offer.key, now: MISSED + 41 * MIN });
  assert.equal(post.state, 'scheduled');
  assert.equal(publishJobs(w.db, w.post).length, 1);
  assert.equal(publishJobs(w.db, w.post)[0].idempotency_key, `publish:${offer.key}`, 'the job key comes from the offer key');
  assert.throws(() => useCatchUpOffer(w.db, w.settings, { key: offer.key, now: MISSED + 41 * MIN + 500 }), /no longer available|already used/);
  assert.equal(publishJobs(w.db, w.post).length, 1, 'still one job');
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?', 'post.catch_up').n, 1);
  assert.ok(w.db.get('SELECT used_at FROM catch_up_offers WHERE offer_key = ?', offer.key).used_at);
});

test('two clicks on one offer before anything else: one publish (the ledger and the job key both hold)', async () => {
  const w = await world();
  const [offer] = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  const outcomes = [1, 2].map(() => { try { return useCatchUpOffer(w.db, w.settings, { key: offer.key, now: MISSED + 41 * MIN }); } catch (err) { return err; } });
  assert.equal(outcomes.filter((o) => o instanceof Error).length, 1);
  assert.equal(publishJobs(w.db, w.post).length, 1);
});

test('a click on a key that is not offered, expired, or invalid queues nothing', async () => {
  const w = await world();
  const [offer] = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  for (const [key, now] of [['post_x@2026-01-01T00:00:00.000Z', MISSED + MIN], [offer.key, MISSED + 13 * HOUR], ['', MISSED + MIN], [undefined, MISSED + MIN]]) {
    assert.throws(() => useCatchUpOffer(w.db, w.settings, { key, now }), /offer|key/i);
  }
  assert.equal(publishJobs(w.db, w.post).length, 0);
  assert.equal(w.db.get('SELECT state FROM posts WHERE id = ?', w.post).state, 'missed');
});

test('a click is refused when the platform was turned off after the offer', async () => {
  const w = await world({ platforms: ['facebook'] });
  const [offer] = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  const off = { ...w.settings, publishing: { ...w.settings.publishing, platforms: ['youtube'] } };
  assert.throws(() => useCatchUpOffer(w.db, off, { key: offer.key, now: MISSED + 41 * MIN }), /no longer available/);
  assert.equal(publishJobs(w.db, w.post).length, 0);
});

test('a click is refused when the approval was revoked after the offer was shown', async () => {
  const w = await world();
  const [offer] = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  w.db.run("UPDATE approvals SET revoked_at = ?, revoked_reason = 'cover changed after approval' WHERE id = ?", iso(MISSED + 41 * MIN), approvalOf(w.db, w.post));
  assert.throws(() => useCatchUpOffer(w.db, w.settings, { key: offer.key, now: MISSED + 42 * MIN }), /no longer available/);
  assert.equal(publishJobs(w.db, w.post).length, 0);
});

test('a restart in the middle of an offer: the offer survives with the same key and nothing is posted', async () => {
  const w = await world();
  const [before] = catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  const file = w.db.raw.location();
  w.db.close();
  const reopened = openDatabase(file); // the app starts again
  try {
    const [after] = catchUpOffers(reopened, w.settings, MISSED + 41 * MIN);
    assert.equal(after.key, before.key, 'the same miss reuses the key');
    assert.equal(reopened.all('SELECT * FROM catch_up_offers').length, 1, 'no second key was minted');
    assert.equal(publishJobs(reopened, w.post).length, 0, 'a restart posts nothing');
    assert.equal(reopened.get('SELECT state FROM posts WHERE id = ?', w.post).state, 'missed');
    // After the restart the real clock is far past 12 h, but offers follow the clock they are given.
    assert.equal(catchUpOffers(reopened, w.settings, MISSED + 5 * HOUR).length, 1);
    // A click after the restart still works once.
    useCatchUpOffer(reopened, w.settings, { key: after.key, now: MISSED + 42 * MIN });
    assert.equal(publishJobs(reopened, w.post).length, 1);
  } finally {
    reopened.close();
  }
});

test('down step: with the table dropped the offers simply vanish and the app works', async () => {
  const w = await world();
  catchUpOffers(w.db, w.settings, MISSED + 40 * MIN);
  const copy = path.join(paths.data, `down-step-${Date.now()}.db`);
  w.db.raw.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
  const small = openDatabase(copy);
  try {
    small.raw.exec('DROP TABLE catch_up_offers');
    assert.deepEqual(catchUpOffers(small, w.settings, MISSED + 41 * MIN), [], 'no table: no offers, no error');
    assert.throws(() => useCatchUpOffer(small, w.settings, { key: `${w.post}@${iso(MISSED)}`, now: MISSED + 41 * MIN }), /no longer available/);
    assert.equal(small.get('SELECT state FROM posts WHERE id = ?', w.post).state, 'missed', 'the post is as it was');
    assert.equal(small.raw.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    // The older app (before this migration) forgets the version row too: opening again builds the table anew, empty.
    small.raw.exec('DELETE FROM schema_migrations WHERE version = 36');
  } finally {
    small.close();
  }
  const again = openDatabase(copy);
  try {
    assert.equal(again.all('SELECT * FROM catch_up_offers').length, 0);
    assert.equal(catchUpOffers(again, w.settings, MISSED + 41 * MIN).length, 1, 'the offer is worked out again from the attempts');
    assert.equal(again.raw.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally {
    again.close();
    for (const f of [copy, `${copy}-wal`, `${copy}-shm`]) fs.rmSync(f, { force: true });
  }
});

test('an offer says why in plain words, for every miss reason', async () => {
  const w = await world();
  const reasons = { asleep: /laptop was asleep/, worker_busy: /busy with another job/, lane_busy: /busy sending another video/, approval_revoked: /approval was revoked/, retry: /retry/, other: /off or offline/ };
  for (const [code, pattern] of Object.entries(reasons)) {
    w.db.run('UPDATE publish_attempts SET details_json = ? WHERE post_id = ?', JSON.stringify({ missReason: code }), w.post);
    const [offer] = catchUpOffers(w.db, w.settings, MISSED + MIN);
    assert.equal(offer.reasonCode, code);
    assert.match(offer.because, pattern);
  }
  // An older row has no code: its words say which reason it was.
  w.db.run('UPDATE publish_attempts SET details_json = NULL, error = ? WHERE post_id = ?', 'Missed its slot by 32 min (computer asleep or off). Policy "hold_for_review": not published automatically.', w.post);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + MIN)[0].reasonCode, 'asleep');
});
