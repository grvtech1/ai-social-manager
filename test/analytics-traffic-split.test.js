// Pick 7 (R&D nov11): analytics that change decisions.
// 1. insightPlaybackLocationType split (Shorts feed vs search vs watch) per video
// 2. videos.batchGetStats for public counts (separate quota bucket)
// 3. view-definition change note (Aug 27 2026 boundary)
// 4. nNeeded: N more videos per side to reach 90% confidence
//
// All tests are offline: no live API calls, no tokens.
import './helpers.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';

// ─── Module-level mock server for youtubePlaybackLocationSplit ────────────────
// The ANALYTICS constant in youtube.js is set at module-load time from ASM_TEST_YT_ANALYTICS.
// We start the server here (before any test) and set the env var so the first import of youtube.js
// picks up the mock URL.
let _analyticsServer;
let _analyticsResponse = null; // set per-test

before(async () => {
  _analyticsServer = http.createServer((req, res) => {
    if (_analyticsResponse) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(_analyticsResponse));
    } else {
      res.writeHead(500);
      res.end('no mock response set');
    }
  });
  await new Promise((r) => _analyticsServer.listen(0, '127.0.0.1', r));
  process.env.ASM_TEST_YT_ANALYTICS = `http://127.0.0.1:${_analyticsServer.address().port}`;
});

after(async () => {
  if (_analyticsServer) await new Promise((r) => _analyticsServer.close(r));
});

// --- fixture helpers ---

function publishedPost(db, { platform = 'youtube', publishedAt = '2026-10-01T10:00:00.000Z', remoteId = 'vid_abc' } = {}) {
  const id = newId('pst');
  db.run(
    "INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at) VALUES (?, 'cnt_x', ?, 'ver_x', 'apr_x', 'published', 'api', ?, ?, ?, ?)",
    id, platform, remoteId, publishedAt, publishedAt, publishedAt,
  );
  return id;
}

function insertObs(db, postId, metric, value, ageH = 72) {
  db.run(
    "INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'youtube', ?, ?, ?, ?, 'test', 'api')",
    postId, metric, value, nowIso(), ageH,
  );
}

// ─── 1. youtubePlaybackLocationSplit ─────────────────────────────────────────
// The mock server is started in `before` above and ASM_TEST_YT_ANALYTICS is set before the
// first import of youtube.js, so the ANALYTICS constant in the module picks up the mock URL.

test('youtubePlaybackLocationSplit: maps API rows to { LOCATION: views }', async () => {
  _analyticsResponse = {
    columnHeaders: [{ name: 'insightPlaybackLocationType' }, { name: 'views' }],
    rows: [['SEARCH', 120], ['SHORTS_FEED', 20], ['WATCH', 40]],
  };
  const { youtubePlaybackLocationSplit } = await import('../src/publishing/youtube.js');
  const split = await youtubePlaybackLocationSplit({ accessToken: 'tok', videoId: 'vid_abc', startDate: '2026-09-01', endDate: '2026-10-01' });
  assert.deepEqual(split, { SEARCH: 120, SHORTS_FEED: 20, WATCH: 40 });
});

test('youtubePlaybackLocationSplit: returns null when API has no rows yet', async () => {
  _analyticsResponse = {
    columnHeaders: [{ name: 'insightPlaybackLocationType' }, { name: 'views' }],
    rows: [],
  };
  const { youtubePlaybackLocationSplit } = await import('../src/publishing/youtube.js');
  const split = await youtubePlaybackLocationSplit({ accessToken: 'tok', videoId: 'v', startDate: '2026-01-01', endDate: '2026-10-01' });
  assert.equal(split, null);
});

// ─── 2. Traffic split stored in DB and read by platformStats ─────────────────

test('platformStats for youtube includes trafficSplit when traffic_* metrics are stored', async () => {
  const { platformStats } = await import('../src/analytics/why-views.js');
  const db = freshDb();
  try {
    const id = publishedPost(db);
    insertObs(db, id, 'views', 180);
    insertObs(db, id, 'traffic_SEARCH', 120);
    insertObs(db, id, 'traffic_SHORTS_FEED', 20);
    insertObs(db, id, 'traffic_WATCH', 40);

    const latest = db.all(
      "SELECT metric, value FROM metric_observations WHERE post_id = ? AND metric != 'retention_curve' ORDER BY collected_at DESC",
      id,
    ).reduce((acc, r) => (r.metric in acc ? acc : { ...acc, [r.metric]: r.value }), {});

    const stats = platformStats('youtube', latest, 60);
    assert.ok(stats.trafficSplit, 'trafficSplit present');
    assert.equal(stats.trafficSplit.SEARCH, 120);
    assert.equal(stats.trafficSplit.SHORTS_FEED, 20);
    assert.equal(stats.trafficSplit.WATCH, 40);
    assert.equal(stats.trafficSplit.total, 180, 'total is sum of all locations');
  } finally {
    db.close();
  }
});

test('platformStats returns no trafficSplit when no traffic_* metrics stored', async () => {
  const { platformStats } = await import('../src/analytics/why-views.js');
  const db = freshDb();
  try {
    const id = publishedPost(db);
    insertObs(db, id, 'views', 180);
    const latest = { views: 180 };
    const stats = platformStats('youtube', latest, 60);
    assert.equal(stats.trafficSplit, null, 'null when not stored');
  } finally {
    db.close();
  }
});

// ─── 3. View definition change boundary note ──────────────────────────────────

test('VIEW_DEF_CHANGE_DATE constant is 2026-08-27', async () => {
  const { VIEW_DEF_CHANGE_DATE } = await import('../src/analytics/why-views.js');
  assert.equal(VIEW_DEF_CHANGE_DATE, '2026-08-27');
});

test('whyViews marks videos published before Aug 27 2026 with viewDefOld', async () => {
  const { whyViews } = await import('../src/analytics/why-views.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    // Post published before the view-def change
    const oldPost = newId('pst');
    db.run(
      "INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', 'ver_x', 'apr_x', 'published', 'api', 'old_vid', ?, ?, ?)",
      oldPost, newId('cnt'), '2026-07-01T10:00:00.000Z', '2026-07-01T10:00:00.000Z', '2026-07-01T10:00:00.000Z',
    );
    db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, 'Old video', 'ai-in-30', 'news', 'published', ?, ?)", db.get("SELECT content_id FROM posts WHERE id = ?", oldPost).content_id, nowIso(), nowIso());

    // Post published after the view-def change
    const newPost = newId('pst');
    db.run(
      "INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, published_at, created_at, updated_at) VALUES (?, ?, 'youtube', 'ver_y', 'apr_y', 'published', 'api', 'new_vid', ?, ?, ?)",
      newPost, newId('cnt'), '2026-09-15T10:00:00.000Z', '2026-09-15T10:00:00.000Z', '2026-09-15T10:00:00.000Z',
    );
    db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, 'New video', 'ai-in-30', 'news', 'published', ?, ?)", db.get("SELECT content_id FROM posts WHERE id = ?", newPost).content_id, nowIso(), nowIso());

    const result = whyViews(db);
    const oldVideo = result.videos.find((v) => v.platforms.youtube?.postId === oldPost);
    const newVideo = result.videos.find((v) => v.platforms.youtube?.postId === newPost);
    assert.ok(oldVideo, 'old video present');
    assert.ok(newVideo, 'new video present');
    assert.equal(oldVideo.platforms.youtube.viewDefOld, true, 'old video flagged');
    assert.equal(newVideo.platforms.youtube.viewDefOld, false, 'new video not flagged');
  } finally {
    db.close();
  }
});

// ─── 4. batchVideoStats (separate quota bucket) ───────────────────────────────

test('createYoutubePublic.batchVideoStats: maps batchGetStats response to views/likes/comments', async () => {
  const { createYoutubePublic } = await import('../src/research/youtube-public.js');
  const fakeResp = {
    kind: 'youtube#batchGetStatsResponse',
    items: [
      { id: 'vid_abc', statistics: { viewCount: '500', likeCount: '25', commentCount: '3' } },
    ],
    summary: { requestedVideoCount: 1, succeededVideoCount: 1, failedVideoCount: 0, failedVideoIds: [] },
  };

  const db = freshDb();
  try {
    const yt = createYoutubePublic({
      db,
      apiKey: 'test-key',
      timeZone: 'Asia/Kolkata',
      fetchImpl: async (url) => ({
        ok: true,
        json: async () => fakeResp,
      }),
    });
    const stats = await yt.batchVideoStats(['vid_abc']);
    assert.equal(stats.length, 1);
    assert.equal(stats[0].videoId, 'vid_abc');
    assert.equal(stats[0].views, 500);
    assert.equal(stats[0].likes, 25);
    assert.equal(stats[0].comments, 3);
  } finally {
    db.close();
  }
});

test('createYoutubePublic.batchVideoStats: empty input returns empty array', async () => {
  const { createYoutubePublic } = await import('../src/research/youtube-public.js');
  const db = freshDb();
  try {
    const yt = createYoutubePublic({
      db, apiKey: 'test-key',
      fetchImpl: async () => { throw new Error('should not be called'); },
    });
    const stats = await yt.batchVideoStats([]);
    assert.deepEqual(stats, []);
  } finally {
    db.close();
  }
});

// ─── 5. nNeeded: N more videos per side ──────────────────────────────────────
// nNeeded takes plain number arrays (same convention as pBetter in production: learning.js does
// of(variant) = valued.filter(...).map((x) => x.value) before calling pBetter).

test('nNeeded returns 0 when pBetter already >= target', async () => {
  const { nNeeded } = await import('../src/analytics/bayes.js');
  // Side A clearly worse (all 0.1) vs B clearly better (all 0.9) → pBetter ≈ 1 → already confident
  const a = [0.1, 0.1, 0.1, 0.1, 0.1];
  const b = [0.9, 0.9, 0.9, 0.9, 0.9];
  const n = nNeeded(a, b, 'avg_view_pct');
  assert.equal(n, 0, 'already confident');
});

test('nNeeded returns null when sides are too small (< 2 each)', async () => {
  const { nNeeded } = await import('../src/analytics/bayes.js');
  const a = [0.5];
  const b = [0.6, 0.7];
  assert.equal(nNeeded(a, b, 'avg_view_pct'), null, 'one-video side → null');
});

test('nNeeded never returns 0 when pBetter < target (returns positive int or null)', async () => {
  const { nNeeded } = await import('../src/analytics/bayes.js');
  // A has the highest single value (0.70) so pBetter < 0.9 — genuinely unsure.
  // nNeeded should return either a positive int (found it) or null (not reachable within maxN).
  const a = [0.30, 0.70, 0.50];
  const b = [0.45, 0.55, 0.52];
  const n = nNeeded(a, b, 'avg_view_pct');
  // The function should not say "already there" (n=0), because we are not.
  assert.notEqual(n, 0, 'must not claim confidence when there is none');
  assert.ok(n === null || (typeof n === 'number' && Number.isInteger(n) && n > 0), `expected null or positive integer, got ${n}`);
});
