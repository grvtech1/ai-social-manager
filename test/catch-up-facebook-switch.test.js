// W0.4 catch-up x W0.5 "Post to Facebook" switch: an offer never brings back a Facebook slot the switch kept from going out.
// Rule: a missed Facebook post is offered only if Facebook was on for the whole time from its slot to now.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { catchUpOffers, useCatchUpOffer } from '../src/publishing/catch-up.js';
import { setFacebookSwitch, facebookOffBetween } from '../src/publishing/facebook-switch.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const SLOT = Date.UTC(2026, 10, 12, 14, 30, 0);
const MISSED = Date.UTC(2026, 10, 12, 15, 0, 0);
const iso = (ms) => new Date(ms).toISOString();

async function fbWorld() {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  saveAccount(db, 'facebook', { status: 'connected' });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const [post] = schedulePublishing(db, settings, item.id, { platforms: ['facebook'] });
  db.run("UPDATE posts SET state = 'missed', scheduled_at = ?, attempts = 1 WHERE id = ?", iso(SLOT), post);
  db.run("UPDATE jobs SET status = 'succeeded' WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?", post);
  db.run("INSERT INTO publish_attempts (post_id, attempt_no, started_at, finished_at, outcome, error, details_json) VALUES (?, 1, ?, ?, 'missed', 'Missed its slot', ?)",
    post, iso(MISSED - 100), iso(MISSED), JSON.stringify({ missReason: 'asleep' }));
  return { db, settings, post };
}

test('facebookOffBetween: a period overlapping [from, to] counts; one fully before or after does not', () => {
  const db = freshDb();
  assert.equal(facebookOffBetween(db, iso(SLOT), iso(MISSED)), false, 'never switched off');
  setFacebookSwitch(db, false, { now: SLOT - 2 * HOUR });
  setFacebookSwitch(db, true, { now: SLOT - HOUR });
  assert.equal(facebookOffBetween(db, iso(SLOT), iso(MISSED)), false, 'off and back on before the slot');
  setFacebookSwitch(db, false, { now: MISSED + HOUR });
  assert.equal(facebookOffBetween(db, iso(SLOT), iso(MISSED)), false, 'switched off only after the range');
  assert.equal(facebookOffBetween(db, iso(SLOT), iso(MISSED + 2 * HOUR)), true, 'open period inside the range');
});

test('Facebook on the whole time: the missed Facebook slot is offered as before', async () => {
  const w = await fbWorld();
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 30 * MIN).length, 1);
});

test('Facebook off now: no offer, and a click is refused (nothing queued)', async () => {
  const w = await fbWorld();
  const key = catchUpOffers(w.db, w.settings, MISSED + 10 * MIN)[0].key;
  setFacebookSwitch(w.db, false, { now: MISSED + 20 * MIN });
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 30 * MIN).length, 0);
  assert.throws(() => useCatchUpOffer(w.db, w.settings, { key, now: MISSED + 30 * MIN }), /no longer available/);
  assert.equal(w.db.get("SELECT used_at FROM catch_up_offers WHERE offer_key = ?", key).used_at, null, 'the key is not used up');
});

test('Facebook off for a while after the miss and back on: still no offer (flip-back never posts a stale slot)', async () => {
  const w = await fbWorld();
  setFacebookSwitch(w.db, false, { now: MISSED + 20 * MIN });
  setFacebookSwitch(w.db, true, { now: MISSED + 2 * HOUR });
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 3 * HOUR).length, 0);
});

test('a slot that fell in an off period is never offered, even in a replay of the past', async () => {
  const w = await fbWorld();
  setFacebookSwitch(w.db, false, { now: SLOT - HOUR });
  setFacebookSwitch(w.db, true, { now: SLOT + 10 * MIN });
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 30 * MIN).length, 0);
  assert.equal(catchUpOffers(w.db, w.settings, MISSED + 30 * MIN, { replay: true }).length, 0);
});
