// 14 Nov 2026: Stats page does not show views for posts < 72 h old; Facebook has no views column.
// Fix: dashboardSummary adds `latest` (newest views obs per post) and `viewsByPlatform` summary.
// TDD — these fail until the implementation is in src/analytics/learning.js.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { dashboardSummary } from '../src/analytics/learning.js';
import { newId, nowIso } from '../src/core/util.js';

/** Minimal published post: content_item + content_version + post. */
function pubPost(db, platform, title = 'Test video') {
  const contentId = newId('cnt');
  const versionId = newId('ver');
  const postId = newId('pst');
  const now = nowIso();
  db.run(
    'INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    contentId, title, 'ai-news', 'ai', 'published', now, now
  );
  db.run(
    'INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)',
    versionId, contentId, '{}', 'h', 'test', now
  );
  db.run(
    'INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    postId, contentId, platform, versionId, 'apr_fake', 'published', 'api', now, now, now
  );
  return postId;
}

function obs(db, postId, platform, metric, value, collectedAt = nowIso(), ageHours = 72) {
  db.run(
    "INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, 'test', 'api')",
    postId, platform, metric, value, collectedAt, ageHours
  );
}

// ---- latest per post ----

test('latest is null for a post with no metric observations', () => {
  const db = freshDb();
  try {
    pubPost(db, 'youtube');
    const { posts } = dashboardSummary(db, settingsFor(db));
    assert.ok(posts.every((p) => p.latest === null), 'every post without observations has latest = null');
  } finally { db.close(); }
});

test('latest.value is the newest views observation — picks up data outside the 72 h snapshot window', () => {
  const db = freshDb();
  try {
    const id = pubPost(db, 'youtube');
    // at post_age 72 h (in snapshot window) with an older collectedAt
    obs(db, id, 'youtube', 'views', 100, '2026-11-01T10:00:00.000Z', 72);
    // at post_age 10 h (outside the ±35% window around 72 h), but most recently collected
    obs(db, id, 'youtube', 'views', 200, '2026-11-13T10:00:00.000Z', 10);
    const { posts } = dashboardSummary(db, settingsFor(db));
    const p = posts.find((x) => x.id === id);
    assert.equal(p.latest.value, 200, 'newest collected_at wins, even when outside the 72 h window');
    assert.equal(p.latest.at, '2026-11-13T10:00:00.000Z');
    assert.equal(p.raw.views, 100, 'raw.views still shows the 72 h snapshot value');
  } finally { db.close(); }
});

test('Facebook latest prefers views metric over plays; falls back to plays when views is absent', () => {
  const db = freshDb();
  try {
    const withViews = pubPost(db, 'facebook', 'FB views post');
    const withPlays = pubPost(db, 'facebook', 'FB plays-only post');
    // withViews: has both; plays is MORE RECENT but views should still win
    obs(db, withViews, 'facebook', 'views', 500, '2026-11-13T12:00:00.000Z', 72);
    obs(db, withViews, 'facebook', 'plays', 400, '2026-11-13T13:00:00.000Z', 73);
    // withPlays: only plays metric stored
    obs(db, withPlays, 'facebook', 'plays', 300, '2026-11-13T12:00:00.000Z', 72);
    const { posts } = dashboardSummary(db, settingsFor(db));
    const p1 = posts.find((x) => x.id === withViews);
    const p2 = posts.find((x) => x.id === withPlays);
    assert.equal(p1.latest.value, 500, 'views metric preferred over plays even when plays is newer');
    assert.equal(p2.latest.value, 300, 'plays used as fallback when views is absent');
  } finally { db.close(); }
});

// ---- viewsByPlatform summary ----

test('viewsByPlatform exists for all three platforms when the database is empty', () => {
  const db = freshDb();
  try {
    const { viewsByPlatform } = dashboardSummary(db, settingsFor(db));
    for (const pl of ['youtube', 'instagram', 'facebook']) {
      assert.ok(pl in viewsByPlatform, `${pl} key present`);
      assert.equal(viewsByPlatform[pl].posts, 0);
      assert.equal(viewsByPlatform[pl].withViews, 0);
      assert.equal(viewsByPlatform[pl].median, null);
      assert.equal(viewsByPlatform[pl].lastCollectedAt, null);
      assert.equal(viewsByPlatform[pl].newest, null);
      assert.equal(viewsByPlatform[pl].n, 0);
    }
  } finally { db.close(); }
});

test('viewsByPlatform counts posts and withViews independently per platform', () => {
  const db = freshDb();
  try {
    const yt1 = pubPost(db, 'youtube');
    const yt2 = pubPost(db, 'youtube'); // no views
    const ig1 = pubPost(db, 'instagram');
    const fb1 = pubPost(db, 'facebook'); // no views
    obs(db, yt1, 'youtube', 'views', 300);
    obs(db, ig1, 'instagram', 'views', 150);
    const { viewsByPlatform } = dashboardSummary(db, settingsFor(db));
    assert.equal(viewsByPlatform.youtube.posts, 2, 'both youtube posts counted');
    assert.equal(viewsByPlatform.youtube.withViews, 1, 'only 1 has a views obs');
    assert.equal(viewsByPlatform.youtube.median, 300);
    assert.equal(viewsByPlatform.youtube.n, 1);
    assert.equal(viewsByPlatform.instagram.posts, 1);
    assert.equal(viewsByPlatform.instagram.withViews, 1);
    assert.equal(viewsByPlatform.instagram.median, 150);
    assert.equal(viewsByPlatform.facebook.posts, 1);
    assert.equal(viewsByPlatform.facebook.withViews, 0);
    assert.equal(viewsByPlatform.facebook.median, null, 'null not 0 when no views');
  } finally { db.close(); }
});

test('viewsByPlatform median is the median of all latest views on that platform', () => {
  const db = freshDb();
  try {
    const ids = ['youtube', 'youtube', 'youtube'].map((pl) => pubPost(db, pl));
    obs(db, ids[0], 'youtube', 'views', 100);
    obs(db, ids[1], 'youtube', 'views', 300);
    obs(db, ids[2], 'youtube', 'views', 500);
    const { viewsByPlatform } = dashboardSummary(db, settingsFor(db));
    assert.equal(viewsByPlatform.youtube.median, 300, 'median of 100, 300, 500 = 300');
  } finally { db.close(); }
});

test('viewsByPlatform.lastCollectedAt is the most recent collection time across all posts', () => {
  const db = freshDb();
  try {
    const yt1 = pubPost(db, 'youtube');
    const yt2 = pubPost(db, 'youtube');
    obs(db, yt1, 'youtube', 'views', 100, '2026-11-10T10:00:00.000Z');
    obs(db, yt2, 'youtube', 'views', 200, '2026-11-13T12:00:00.000Z');
    const { viewsByPlatform } = dashboardSummary(db, settingsFor(db));
    assert.equal(viewsByPlatform.youtube.lastCollectedAt, '2026-11-13T12:00:00.000Z');
  } finally { db.close(); }
});

test('viewsByPlatform.newest is the post with the highest latest views', () => {
  const db = freshDb();
  try {
    const yt1 = pubPost(db, 'youtube', 'low views video');
    const yt2 = pubPost(db, 'youtube', 'high views video');
    obs(db, yt1, 'youtube', 'views', 100);
    obs(db, yt2, 'youtube', 'views', 500);
    const { viewsByPlatform } = dashboardSummary(db, settingsFor(db));
    assert.equal(viewsByPlatform.youtube.newest.views, 500);
    assert.equal(viewsByPlatform.youtube.newest.title, 'high views video');
  } finally { db.close(); }
});

test('viewsByPlatform.facebook counts plays-only posts in withViews (plays is the Facebook fallback)', () => {
  const db = freshDb();
  try {
    const fb = pubPost(db, 'facebook', 'fb plays only');
    obs(db, fb, 'facebook', 'plays', 1000);
    const { viewsByPlatform } = dashboardSummary(db, settingsFor(db));
    assert.equal(viewsByPlatform.facebook.withViews, 1, 'plays fallback counts as a views observation');
    assert.equal(viewsByPlatform.facebook.median, 1000);
  } finally { db.close(); }
});
