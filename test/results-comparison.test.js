import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { parseNumberValues, recordNumbers } from '../src/analytics/manual-numbers.js';
import { addTrackedLink, recordTrackedNumbers } from '../src/analytics/tracked-links.js';
import { buildCheckIns, comparisonPosts, postComparison, saveComparisonNumbers } from '../src/analytics/post-comparison.js';

const reading = (metric, value, age, snapshot_label, source = 'api') => ({
  metric, value, post_age_hours: age, snapshot_label, source,
});

test('Shown in feed accepts whole YouTube counts and distinguishes zero from blank', () => {
  assert.deepEqual(parseNumberValues('youtube', { shownInFeed: '0', stayedPct: '' }), [{ metric: 'shownInFeed', value: 0 }]);
  assert.throws(() => parseNumberValues('youtube', { shownInFeed: '3.5' }), /whole number/);
  assert.throws(() => parseNumberValues('instagram', { shownInFeed: 1 }), /Unknown/);
});

test('check-ins use the nearest in-window reading, keeping its actual age and source', () => {
  const result = buildCheckIns([
    reading('views', 999, 140, '24h'),
    reading('views', 150, 73, '72h'),
    reading('views', 130, 74, '72h'),
    reading('shownInFeed', 0, 24, '24h', 'manual_form'),
    reading('stayedToWatchPct', 33.4, 25, 'manual', 'manual_form'),
    reading('views', 311, 170, '168h'),
    reading('reels_skip_rate', 75, null, '24h'),
    reading('shares', 7, 24, '72h'),
  ]);
  assert.deepEqual(result.map(x => [x.hours, x.metrics.views?.value ?? null]), [[24, null], [72, 150], [168, 311]]);
  assert.deepEqual(result[0].metrics.shownInFeed, { value: 0, ageHours: 24, source: 'manual_form' });
  assert.equal(result[0].metrics.stayedToWatchPct.value, 33.4);
  assert.equal(result[0].metrics.reels_skip_rate, undefined);
  assert.equal(result[0].metrics.shares, undefined);
});

test('ties use the newest supplied observation and a lifetime export cannot fill a week-old check-in', () => {
  const windows = buildCheckIns([
    reading('views', 401, 72, '72h'),
    reading('views', 399, 72, '72h'),
    reading('views', 1600, 960, 'csv'),
  ]);
  assert.equal(windows[1].metrics.views.value, 401);
  assert.equal(windows[2].metrics.views, undefined);
});

test('published and tracked-only posts compare using stored readings; duplicates and mixed platforms are rejected', () => {
  const db = freshDb();
  const publishedAt = new Date(Date.now() - 24 * 3600000).toISOString();
  const addPost = (id, state, remoteId) => {
    db.run("INSERT OR IGNORE INTO content_items (id,title,state,created_at,updated_at) VALUES ('item','Test short','published',?,?)", publishedAt, publishedAt);
    db.run("INSERT INTO posts (id,content_id,platform,version_id,approval_id,state,mode,remote_id,published_at,created_at,updated_at) VALUES (?,'item','youtube',?,'approval',?,'manual',?,?,?,?)",
      id, id, state, remoteId, publishedAt, publishedAt, publishedAt);
  };
  try {
    addPost('app-post', 'published', 'abc123DEF45');
    addPost('hidden-post', 'failed', 'abc123DEF48');
    addTrackedLink(db, { platform:'youtube', title:'Duplicate', url:'https://youtu.be/abc123DEF45', publishedAt });
    const uniqueLink = addTrackedLink(db, { platform:'youtube', title:'Outside app', url:'https://youtu.be/abc123DEF46', publishedAt });
    const ig = addTrackedLink(db, { platform:'instagram', title:'Instagram', url:'https://www.instagram.com/reel/abc123DEF47/', publishedAt });
    recordNumbers(db, 'app-post', { label:'24h', values:{ shownInFeed:540, stayedPct:39.5 } });
    recordTrackedNumbers(db, uniqueLink.id, { values:{ shownInFeed:0 }, ages:[24,72,168] });
    const posts = comparisonPosts(db);
    assert.deepEqual(new Set(posts.map(p => p.id)), new Set(['app-post', uniqueLink.id, ig.id]));
    const result = postComparison(db, 'app-post', uniqueLink.id);
    assert.deepEqual(result.checkIns.map(c => c.hours), [24,72,168]);
    assert.equal(result.checkIns[0].a.shownInFeed.value, 540);
    assert.equal(result.checkIns[0].b.shownInFeed.value, 0);
    assert.equal(result.checkIns[0].b.stayedToWatchPct, undefined);
    assert.deepEqual(saveComparisonNumbers(db, uniqueLink.id, { hours: 24, values: { shownInFeed: 12 } }), { saved: 1 });
    assert.deepEqual(saveComparisonNumbers(db, ig.id, { hours: 24, values: { skipRate: 64.2 } }), { saved: 1 });
    assert.equal(db.get("SELECT value FROM metric_observations WHERE post_id = ? AND metric = 'reels_skip_rate'", ig.id).value, 64.2);
    const saved = postComparison(db, 'app-post', uniqueLink.id);
    assert.equal(saved.checkIns[0].b.shownInFeed.value, 12);
    assert.deepEqual(saved.b.availableHours, [24]);
    assert.equal(saved.checkIns[1].b.shownInFeed, undefined);
    assert.equal(saved.checkIns[2].b.shownInFeed, undefined);
    assert.throws(() => saveComparisonNumbers(db, uniqueLink.id, { hours: 72, values: { shownInFeed: 99 } }), /not due yet/);
    assert.throws(() => saveComparisonNumbers(db, ig.id, { hours: 24, values: { shownInFeed: 99 } }), /for this platform/);
    assert.throws(() => postComparison(db, 'app-post', ig.id), /same platform/);
    assert.throws(() => postComparison(db, 'app-post', 'app-post'), /two different/);
    assert.throws(() => postComparison(db, 'app-post', 'hidden-post'), /not found/i);
  } finally { db.close(); }
});

test('missed checkpoints accept historical readings for both post types, without making old numbers look current', () => {
  const db = freshDb();
  const publishedAt = new Date(Date.now() - 240 * 3600000).toISOString();
  try {
    db.run("INSERT INTO content_items (id,title,state,created_at,updated_at) VALUES ('older','Older short','published',?,?)", publishedAt, publishedAt);
    db.run("INSERT INTO posts (id,content_id,platform,version_id,approval_id,state,mode,published_at,created_at,updated_at) VALUES ('older-post','older','youtube','v','approval','published','manual',?,?,?)", publishedAt, publishedAt, publishedAt);
    const link = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/abc123DEF47', publishedAt });
    for (const id of ['older-post', link.id]) {
      assert.throws(() => saveComparisonNumbers(db, id, { hours: 24, values: { shownInFeed: 99 } }), /when you got the reading/);
      assert.throws(() => saveComparisonNumbers(db, id, { hours: 24, readingAgeHours: 240, values: { shownInFeed: 99 } }), /reading must be from/);
      assert.throws(() => saveComparisonNumbers(db, id, { hours: 24, readingAgeHours: '24', values: { shownInFeed: 99 } }), /Hours after posting must be a number/);
      saveComparisonNumbers(db, id, { hours: 24, readingAgeHours: 26, values: { shownInFeed: 122 } });
      saveComparisonNumbers(db, id, { hours: 168, readingAgeHours: 168, values: { shownInFeed: 200 } });
      saveComparisonNumbers(db, id, { hours: 24, readingAgeHours: 24, values: { shownInFeed: 120 } });
      const latest = db.get("SELECT post_age_hours FROM metric_observations WHERE post_id = ? ORDER BY collected_at DESC LIMIT 1", id);
      assert.equal(latest.post_age_hours, 168);
    }
    const pair = postComparison(db, 'older-post', link.id);
    for (const side of ['a', 'b']) {
      assert.deepEqual(pair[side].availableHours, [24, 72, 168]);
      assert.equal(pair[side].currentHours, null);
      assert.deepEqual(pair.checkIns[0][side].shownInFeed, { value: 120, ageHours: 24, source: 'manual_form' });
      assert.equal(pair.checkIns[1][side].shownInFeed, undefined);
      assert.equal(pair.checkIns[2][side].shownInFeed.value, 200);
    }
  } finally { db.close(); }
});

test('the window edges named in the error message are accepted and shown (12 Dec review)', () => {
  const db = freshDb();
  const publishedAt = new Date(Date.now() - 240 * 3600000).toISOString();
  try {
    const link = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/abc123DEF48', publishedAt });
    saveComparisonNumbers(db, link.id, { hours: 24, readingAgeHours: 15.6, values: { shownInFeed: 10 } });
    saveComparisonNumbers(db, link.id, { hours: 72, readingAgeHours: 46.8, values: { shownInFeed: 20 } });
    saveComparisonNumbers(db, link.id, { hours: 168, readingAgeHours: 226.8, values: { shownInFeed: 30 } });
    assert.throws(() => saveComparisonNumbers(db, link.id, { hours: 24, readingAgeHours: 15.59, values: { shownInFeed: 1 } }), /from 15.6 to 32.4/);
    const pair = postComparison(db, link.id, addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/abc123DEF49', publishedAt }).id);
    assert.deepEqual(pair.checkIns.map(c => c.a.shownInFeed?.value), [10, 20, 30]);
  } finally { db.close(); }
});

test('a null body or all-blank numbers are refused plainly, nothing saved (12 Dec review)', () => {
  const db = freshDb();
  const publishedAt = new Date(Date.now() - 240 * 3600000).toISOString();
  try {
    const link = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/abc123DEF50', publishedAt });
    assert.throws(() => saveComparisonNumbers(db, link.id, null), err => err.status === 422);
    assert.throws(() => saveComparisonNumbers(db, link.id, { hours: 24, readingAgeHours: 24, values: { shownInFeed: '', stayedPct: ' ' } }),
      err => err.status === 422 && /at least one number/.test(err.message));
    assert.equal(db.get('SELECT COUNT(*) n FROM metric_observations').n, 0);
  } finally { db.close(); }
});

test('the newest in-window manual correction wins over an older reading closer to the check-in', () => {
  const [day] = buildCheckIns([
    reading('shownInFeed', 999, 50, '24h', 'manual_form'),
    reading('shownInFeed', 121, 26, '24h', 'manual_form'),
    reading('shownInFeed', 117, 24, '24h', 'manual_form'),
    reading('views', 37, 24, '24h', 'api'),
  ]);
  assert.equal(day.metrics.shownInFeed.value, 121);
  assert.equal(day.metrics.shownInFeed.ageHours, 26);
  assert.equal(day.metrics.views.value, 37);
});
