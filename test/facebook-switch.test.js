// W0.5 Facebook switch: the setting itself (default on, a missing row means on), its history of off periods,
// the preflight counts, "flipping touches nothing else", the down step, and the eligibility check.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { FB_SWITCH_KEY, facebookWasOffAt, isFacebookOn, setFacebookSwitch, switchStatus } from '../src/publishing/facebook-switch.js';
import { facebookEligibility, facebookPreflight, skippedWhileOff } from '../src/publishing/facebook-switch-report.js';

const T0 = Date.parse('2026-12-01T10:00:00Z');
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();

function seedPost(db, { platform = 'facebook', state = 'scheduled', scheduledAt = iso(T0 + DAY), contentId = newId('cnt') } = {}) {
  const id = newId('post');
  db.run(
    `INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'publish', ?, ?, ?)`,
    id, contentId, platform, newId('ver'), newId('apr'), state, scheduledAt, nowIso(), nowIso(),
  );
  return id;
}

function seedFbRender(db, { revoked = false, contentId = newId('cnt') } = {}) {
  const versionId = newId('ver');
  const renderId = newId('rnd');
  const approvalId = newId('apr');
  db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, 'T', 's', 'p', 'approved', ?, ?)", contentId, nowIso(), nowIso());
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'h', 'test', ?)", versionId, contentId, nowIso());
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, created_at, finished_at, timings_json) VALUES (?, ?, ?, 'succeeded', 'd', 'd/final.mp4', 120, 'upload', ?, ?, ?)",
    renderId, contentId, versionId, nowIso(), nowIso(), JSON.stringify({ fbVersion: { reviewedAt: nowIso() } }));
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at, revoked_at) VALUES (?, ?, ?, ?, 'h', 'v', 'approved', 'owner', ?, ?)",
    approvalId, contentId, versionId, renderId, nowIso(), revoked ? nowIso() : null);
  return { contentId, renderId };
}

test('a missing settings row means Facebook is on (today\'s behaviour)', () => {
  const db = freshDb();
  assert.equal(db.get('SELECT 1 AS x FROM settings WHERE key = ?', FB_SWITCH_KEY), null);
  assert.equal(isFacebookOn(db), true);
  assert.equal(facebookWasOffAt(db, iso(T0)), false);
  assert.deepEqual(switchStatus(db), { on: true, offSince: null });
});

test('flipping off then on records one off period and nothing else', () => {
  const db = freshDb();
  setFacebookSwitch(db, false, { now: T0 });
  assert.equal(isFacebookOn(db), false);
  assert.equal(switchStatus(db).offSince, iso(T0));
  assert.equal(facebookWasOffAt(db, iso(T0 + DAY)), true, 'while off, any later time reads as off');
  setFacebookSwitch(db, true, { now: T0 + 3 * DAY });
  assert.equal(isFacebookOn(db), true);
  assert.equal(facebookWasOffAt(db, iso(T0 + DAY)), true, 'a time inside the closed period stays off');
  assert.equal(facebookWasOffAt(db, iso(T0 - 1)), false, 'before it went off');
  assert.equal(facebookWasOffAt(db, iso(T0 + 3 * DAY)), false, 'at the moment it came back on');
  assert.equal(facebookWasOffAt(db, iso(T0 + 4 * DAY)), false, 'after it came back on');
});

test('setting the same value twice changes nothing (no extra period)', () => {
  const db = freshDb();
  setFacebookSwitch(db, false, { now: T0 });
  setFacebookSwitch(db, false, { now: T0 + DAY });
  assert.equal(switchStatus(db).offSince, iso(T0), 'the first moment it went off is kept');
  setFacebookSwitch(db, true, { now: T0 + 2 * DAY });
  setFacebookSwitch(db, true, { now: T0 + 3 * DAY });
  assert.equal(facebookWasOffAt(db, iso(T0 + 2.5 * DAY)), false);
});

test('a value that is not true or false is refused', () => {
  const db = freshDb();
  assert.throws(() => setFacebookSwitch(db, 'no', { now: T0 }), /On or Off/);
  assert.throws(() => setFacebookSwitch(db, undefined, { now: T0 }), /On or Off/);
});

test('an unreadable row reads as on', () => {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES (?, 'not json', ?)", FB_SWITCH_KEY, nowIso());
  assert.equal(isFacebookOn(db), true);
});

const SNAPSHOT_TABLES = ['approvals', 'posts', 'renders', 'content_items', 'content_versions', 'jobs'];
const snapshot = (db) => Object.fromEntries(SNAPSHOT_TABLES.map((t) => [t, db.all(`SELECT * FROM ${t} ORDER BY 1`)]));

test('flipping off and on leaves approvals, posts, schedule rows (jobs) and renders identical', () => {
  const db = freshDb();
  const { contentId } = seedFbRender(db);
  seedPost(db, { contentId });
  seedPost(db, { platform: 'instagram', contentId });
  const before = snapshot(db);
  setFacebookSwitch(db, false, { now: T0 });
  assert.deepEqual(snapshot(db), before, 'identical after turning off');
  setFacebookSwitch(db, true, { now: T0 + DAY });
  assert.deepEqual(snapshot(db), before, 'identical after turning on');
});

test('down step: deleting the row returns today\'s behaviour and the database stays whole', () => {
  const db = freshDb();
  setFacebookSwitch(db, false, { now: T0 });
  assert.equal(isFacebookOn(db), false);
  db.run('DELETE FROM settings WHERE key = ?', FB_SWITCH_KEY);
  assert.equal(isFacebookOn(db), true);
  assert.equal(facebookWasOffAt(db, iso(T0 + DAY)), false, 'no history, nothing is skipped');
  assert.equal(db.get('PRAGMA integrity_check').integrity_check, 'ok');
});

test('preflight counts queued Facebook posts and Facebook versions, and says nothing is deleted', () => {
  const db = freshDb();
  const a = seedFbRender(db);
  const b = seedFbRender(db);
  seedFbRender(db, { revoked: true });
  seedPost(db, { contentId: a.contentId });
  seedPost(db, { contentId: b.contentId, state: 'pending' });
  seedPost(db, { state: 'published' });
  seedPost(db, { state: 'failed' });
  seedPost(db, { platform: 'instagram' });
  const p = facebookPreflight(db);
  assert.equal(p.posts, 2, 'only scheduled or pending Facebook posts');
  assert.equal(p.versions, 2, 'Facebook versions of approved videos (a revoked approval is not counted)');
  assert.equal(p.message, '2 approved Facebook posts and 2 Facebook versions will not go out while this is off. Nothing is deleted.');
});

test('preflight with nothing queued says so in plain words', () => {
  const db = freshDb();
  const p = facebookPreflight(db);
  assert.equal(p.posts, 0);
  assert.equal(p.versions, 0);
  assert.equal(p.message, 'No approved Facebook posts or Facebook versions are waiting. Nothing is deleted.');
});

test('preflight uses singular words for one', () => {
  const db = freshDb();
  const a = seedFbRender(db);
  seedPost(db, { contentId: a.contentId });
  assert.equal(facebookPreflight(db).message, '1 approved Facebook post and 1 Facebook version will not go out while this is off. Nothing is deleted.');
});

test('a Facebook post whose slot fell inside an off period reads as skipped; a later or published one does not', () => {
  const db = freshDb();
  setFacebookSwitch(db, false, { now: T0 });
  setFacebookSwitch(db, true, { now: T0 + 3 * DAY });
  const inside = db.get('SELECT * FROM posts WHERE id = ?', seedPost(db, { scheduledAt: iso(T0 + DAY), state: 'missed' }));
  const after = db.get('SELECT * FROM posts WHERE id = ?', seedPost(db, { scheduledAt: iso(T0 + 4 * DAY) }));
  const published = db.get('SELECT * FROM posts WHERE id = ?', seedPost(db, { scheduledAt: iso(T0 + DAY), state: 'published' }));
  const insta = db.get('SELECT * FROM posts WHERE id = ?', seedPost(db, { platform: 'instagram', scheduledAt: iso(T0 + DAY) }));
  assert.equal(skippedWhileOff(db, inside), true);
  assert.equal(skippedWhileOff(db, after), false);
  assert.equal(skippedWhileOff(db, published), false);
  assert.equal(skippedWhileOff(db, insta), false);
});

function seedViews(db, views, { platform = 'facebook', publishedAt = nowIso() } = {}) {
  const id = seedPost(db, { platform, state: 'published' });
  db.run('UPDATE posts SET published_at = ? WHERE id = ?', publishedAt, id);
  if (views !== null) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, source) VALUES (?, ?, 'views', ?, ?, 'api')", id, platform, views, nowIso());
  }
  return id;
}

test('eligibility: fewer than 10 Facebook posts with stored views says "Not enough posts yet"', () => {
  const db = freshDb();
  for (let i = 0; i < 9; i += 1) seedViews(db, 5);
  const e = facebookEligibility(db);
  assert.equal(e.enough, false);
  assert.equal(e.eligible, null);
  assert.equal(e.message, 'Not enough posts yet');
});

test('eligibility: the median of the last 10 posts decides (median 1 or more is eligible)', () => {
  const db = freshDb();
  // 10 posts: views 0,0,0,0,1,1,3,5,9,40 -> the middle two are 1 and 1 -> median 1
  [0, 0, 0, 0, 1, 1, 3, 5, 9, 40].forEach((v, i) => seedViews(db, v, { publishedAt: iso(T0 + i * 1000) }));
  const e = facebookEligibility(db);
  assert.equal(e.median, 1);
  assert.equal(e.eligible, true);
  assert.match(e.message, /Median views of the last 10 Facebook posts: 1\. Eligible\./);
});

test('eligibility: a median below 1 is not eligible, and an older post outside the last 10 is ignored', () => {
  const db = freshDb();
  seedViews(db, 1000, { publishedAt: iso(T0 - 10 * DAY) });
  [0, 0, 0, 0, 0, 1, 1, 1, 1, 1].forEach((v, i) => seedViews(db, v, { publishedAt: iso(T0 + i * 1000) }));
  const e = facebookEligibility(db);
  assert.equal(e.median, 0.5);
  assert.equal(e.eligible, false);
  assert.match(e.message, /Not eligible yet/);
});

test('eligibility reads stored numbers only, ignores other platforms, and flips nothing', () => {
  const db = freshDb();
  for (let i = 0; i < 12; i += 1) seedViews(db, 50, { platform: 'instagram' });
  seedViews(db, 4);
  assert.equal(facebookEligibility(db).message, 'Not enough posts yet');
  assert.equal(isFacebookOn(db), true, 'the check never changes the switch');
  assert.equal(db.get('SELECT 1 AS x FROM settings WHERE key = ?', FB_SWITCH_KEY), null, 'and writes no row');
});

test('eligibility: a published post with no stored views is not counted', () => {
  const db = freshDb();
  for (let i = 0; i < 9; i += 1) seedViews(db, 5);
  seedViews(db, null);
  assert.equal(facebookEligibility(db).enough, false);
});
