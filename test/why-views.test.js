// "Views kam kyun?" (20 Oct, his ask): each published video's opening (Instagram's 3-second swipe, YouTube's "stayed
// to watch"), how much was watched and how far it went, next to his own middle values, by who spoke. The numbers here
// are his real ones of 17-18 Oct (murder tip on camera; LTX-2.5 and Gemini 4 Argon in an AI voice). No network.
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { platformStats, speakerOf, verdictOf, whyViews, WHY } from '../src/analytics/why-views.js';

test('who spoke: his face on camera, an avatar, his recorded voice, an AI voice — or unknown without a render', () => {
  assert.equal(speakerOf({ presenter: { mode: 'camera' } }, { tts_provider: 'upload' }), 'face');
  assert.equal(speakerOf({ presenter: { mode: 'avatar' } }, { tts_provider: 'indicf5-clone' }), 'avatar');
  assert.equal(speakerOf({ presenter: { mode: 'none' } }, { tts_provider: 'upload' }), 'voice');
  assert.equal(speakerOf({ presenter: { mode: 'none' } }, { tts_provider: 'indicf5-clone' }), 'ai');
  assert.equal(speakerOf({}, null), 'unknown');
  assert.equal(speakerOf({ presenter: { mode: 'none' } }, { tts_provider: 'camera' }), 'face', 'a finished camera video brought in as a file: only its voice says so');
  assert.equal(speakerOf({ presenter: { mode: 'none' } }, { tts_provider: 'none' }), 'unknown', 'nobody speaks');
});

test('a platform\'s numbers: Instagram watch time in ms read as seconds and as a share of the video; YouTube\'s % viewed', () => {
  const ig = platformStats('instagram', { views: 129, reach: 116, reels_skip_rate: 78, ig_reels_avg_watch_time: 5468, shares: 0 }, 57.8);
  assert.deepEqual([ig.views, ig.skip, ig.avgS, Math.round(ig.share * 100)], [129, 78, 5.468, 9]);
  const yt = platformStats('youtube', { views: 191, stayedToWatchPct: 52.5, averageViewDuration: 30, averageViewPercentage: 54.6 }, 55);
  assert.deepEqual([yt.views, yt.stayed, yt.avgS, yt.share], [191, 52.5, 30, 0.546]);
  assert.equal(platformStats('youtube', { views: 67 }, 87.5).share, null, 'no watch numbers: no share');
  assert.equal(platformStats('facebook', { plays: 3, fb_reels_avg_watch_time: 1615 }, 60).views, 3);
});

test('what the numbers say: early viewing and watch time without a fixed distribution threshold', () => {
  const v = (platforms) => verdictOf({ platforms });
  assert.equal(v({ instagram: { skip: 78, share: 0.09, views: 129 } }).key, 'opening', 'LTX-2.5: 78% swiped');
  assert.match(v({ instagram: { skip: 78, share: 0.09, views: 129 } }).text, /78% swiped in the first 3 s/);
  assert.equal(v({ youtube: { stayed: 20, share: 0.11, views: 23 } }).key, 'opening', 'research paper: 20% stayed');
  assert.equal(v({ instagram: { skip: 55, share: 0.09, views: 129 } }).key, 'middle', 'Argon: they stayed, then left by second 8');
  assert.deepEqual(v({ instagram: { skip: 40, share: 0.5, views: 150 } }), v({ instagram: { skip: 40, share: 0.5, views: 350 } }));
  assert.equal(v({ instagram: { skip: 54, share: 0.7, views: 37 } }).key, 'mixed', 'murder tip: best, not yet good');
  assert.equal(v({ youtube: { views: 135, share: null } }).key, 'early');
  assert.equal(v({ youtube: { views: null } }).key, 'none');
});

// Item 22: the opening verdict must cite the platform whose number actually triggered.
// Bug: skip !== null check was used regardless of which threshold fired, so IG's skip number
// appeared even when only YouTube's stayed-to-watch triggered the opening verdict.
test('item 22 RED: opening text cites the triggering platform, not whichever one is non-null first', () => {
  const v = (platforms) => verdictOf({ platforms });
  // IG skip = 40 is below hookSkip(60) — NOT a trigger.
  // YT stayed = 30 is below hookStayed(50) — IS a trigger.
  // Text must mention YouTube's 30%, not Instagram's 40%.
  const r = v({ instagram: { skip: 40, share: 0.3, views: 80 }, youtube: { stayed: 30, share: 0.3, views: 50 } });
  assert.equal(r.key, 'opening', 'YT stayed 30 triggers opening verdict');
  assert.match(r.text, /30/, 'must cite the YouTube 30%');
  assert.doesNotMatch(r.text, /40/, 'must NOT cite the Instagram 40% (it did not trigger)');

  // Only IG skip triggered (78 >= 60); text cites IG.
  const r2 = v({ instagram: { skip: 78, share: 0.09, views: 129 } });
  assert.equal(r2.key, 'opening');
  assert.match(r2.text, /78/);

  // Both triggered: both numbers appear.
  const r3 = v({ instagram: { skip: 70, share: 0.09, views: 50 }, youtube: { stayed: 30, share: 0.1, views: 30 } });
  assert.equal(r3.key, 'opening');
  assert.match(r3.text, /70/, 'both-trigger: IG 70 appears');
  assert.match(r3.text, /30/, 'both-trigger: YT 30 appears');
});

/** A video the app published, with who spoke, its length and each post's newest numbers. */
async function published(db, settings, { title, mode, tts, duration, at, posts }) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', title, item.id);
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  // Who spoke, as the published version and render say it (set after approval: approving is not what is tested here).
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, presenter: { ...(pkg.presenter ?? {}), mode } }), v.id);
  db.run('UPDATE renders SET tts_provider = ?, duration_s = ? WHERE id = ?', tts, duration, renderId);
  const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  for (const [platform, numbers] of Object.entries(posts)) {
    const id = newId('post');
    db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'published', 'publish', ?, ?, ?, ?, ?)`, id, item.id, platform, approval.version_id, approval.id, `r${id}`, `https://example.com/${id}`, at, at, at);
    for (const [metric, value] of Object.entries(numbers)) {
      db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 24, '24h', 'api')", id, platform, metric, value, at);
    }
  }
  return item.id;
}

test('every published video, newest first, with who spoke, its verdict, his middle values and the kinds compared', async () => {
  const db = freshDb('why-views');
  try {
    const settings = settingsFor(db, {});
    const murder = await published(db, settings, { title: 'AI ne police ko jhoothi murder tip bheji', mode: 'camera', tts: 'upload', duration: 59.2, at: '2026-10-17T08:42:00Z',
      posts: { youtube: { views: 144 }, instagram: { views: 37, reels_skip_rate: 54.2, ig_reels_avg_watch_time: 41925 } } });
    const argon = await published(db, settings, { title: 'Gemini 4 Argon ne ye sab banaya', mode: 'none', tts: 'indicf5-clone', duration: 87.5, at: '2026-10-18T13:42:00Z',
      posts: { youtube: { views: 67 }, instagram: { views: 129, reels_skip_rate: 55, ig_reels_avg_watch_time: 8170 }, facebook: { views: 1 } } });
    const ltx = await published(db, settings, { title: 'LTX-2.5: free AI video', mode: 'none', tts: 'indicf5-clone', duration: 57.8, at: '2026-10-18T16:23:00Z',
      posts: { youtube: { views: 135 }, instagram: { views: 129, reels_skip_rate: 78, ig_reels_avg_watch_time: 5468 } } });
    const w = whyViews(db);
    assert.deepEqual(w.videos.map((v) => [v.contentId, v.speaker, v.verdict.key]), [[ltx, 'ai', 'opening'], [argon, 'ai', 'middle'], [murder, 'face', 'mixed']]);
    assert.equal(w.videos[0].durationS, 57.8);
    assert.deepEqual(Object.keys(w.videos[1].platforms).sort(), ['facebook', 'instagram', 'youtube']);
    assert.equal(w.median.igSkip, 55);
    assert.equal(w.median.ytViews, 135);
    const kinds = Object.fromEntries(w.bySpeaker.map((g) => [g.kind, g]));
    assert.deepEqual([kinds.ai.videos, kinds.ai.early, kinds.ai.igSkip], [2, true, 66.5]);
    assert.deepEqual([kinds.face.videos, kinds.face.early, kinds.face.label], [1, true, 'Your face']);
    assert.equal(w.speakers.ai, 'AI voice');
  } finally {
    db.close();
  }
});

test('who spoke is read from the version its latest post sent: republished in his own voice, it counts as his voice', async () => {
  const db = freshDb('why-views-republished');
  try {
    const settings = settingsFor(db, {});
    const id = await published(db, settings, { title: 'ChatGPT Images 2.5', mode: 'none', tts: 'indicf5-clone', duration: 56.8, at: '2026-10-19T16:32:00Z', posts: { youtube: { views: 40 } } });
    // A newer version, his recorded narration, sent to Instagram a day later.
    const v2 = addVersion(db, id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    const { renderId } = await fakeRenderAndQc(db, id, v2.id);
    await approve(db, id, { reviewer: 'owner', versionId: v2.id, acknowledged: ['disclosure.ai'] });
    db.run("UPDATE renders SET tts_provider = 'upload', duration_s = 54 WHERE id = ?", renderId);
    const approval = db.get('SELECT id FROM approvals WHERE content_id = ? AND version_id = ?', id, v2.id);
    db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
      VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', 'rIG2', 'https://example.com/ig2', '2026-10-20T16:00:00Z', '2026-10-20T16:00:00Z', '2026-10-20T16:00:00Z')`, newId('post'), id, v2.id, approval.id);
    const [v] = whyViews(db).videos;
    assert.deepEqual([v.speaker, v.durationS, v.publishedAt], ['voice', 54, '2026-10-19T16:32:00Z']);
  } finally {
    db.close();
  }
});

/** Another version of the same video, approved and posted: its film is `seconds` long (null = not known). */
async function repost(db, settings, contentId, { platform, seconds, at, numbers = {} }) {
  const v = addVersion(db, contentId, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, contentId, v.id);
  await approve(db, contentId, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  db.run('UPDATE renders SET duration_s = ? WHERE id = ?', seconds, renderId);
  const approval = db.get('SELECT id FROM approvals WHERE content_id = ? AND version_id = ?', contentId, v.id);
  const id = newId('post');
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'published', 'publish', ?, ?, ?, ?, ?)`, id, contentId, platform, v.id, approval.id, `r${id}`, `https://example.com/${id}`, at, at, at);
  for (const [metric, value] of Object.entries(numbers)) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 24, '24h', 'api')", id, platform, metric, value, at);
  }
  return { versionId: v.id, renderId };
}

test('how much was watched is counted on the film that went to that platform: a longer cut posted elsewhere, before or after, changes nothing', async () => {
  const db = freshDb('why-views-lengths');
  const settings = settingsFor(db, {});
  const ig = { instagram: { ig_reels_avg_watch_time: 15000, reels_skip_rate: 40 } };
  const id = await published(db, settings, { title: 'Thirty seconds', mode: 'none', tts: 'upload', duration: 30, at: '2026-10-10T08:00:00Z', posts: ig });
  const now = () => whyViews(db).videos.find((v) => v.contentId === id);
  assert.deepEqual([now().platforms.instagram.share, now().verdict.key], [0.5, 'good']);
  await repost(db, settings, id, { platform: 'youtube', seconds: 60, at: '2026-10-11T08:00:00Z', numbers: { averageViewDuration: 30 } });
  assert.deepEqual([now().platforms.instagram.share, now().platforms.youtube.share, now().verdict.key], [0.5, 0.5, 'good'], 'a 60 s cut on YouTube later');
  await repost(db, settings, id, { platform: 'facebook', seconds: 75, at: '2026-10-09T08:00:00Z' });
  assert.equal(now().platforms.instagram.share, 0.5, 'a 75 s cut on Facebook the day before');
  await repost(db, settings, id, { platform: 'instagram', seconds: 20, at: '2026-10-12T08:00:00Z', numbers: { ig_reels_avg_watch_time: 5000 } });
  assert.equal(now().platforms.instagram.share, 0.25, 'the newest Reel, on its own 20 s');
});

test('the length is the approved film\'s: a newer render does not stand in for it, and an unknown one gives seconds, never a share', async () => {
  const db = freshDb('why-views-no-length');
  const settings = settingsFor(db, {});
  const id = await published(db, settings, { title: 'No length', mode: 'none', tts: 'upload', duration: 30, at: '2026-10-10T08:00:00Z', posts: {} });
  const sent = await repost(db, settings, id, { platform: 'instagram', seconds: null, at: '2026-10-11T08:00:00Z', numbers: { views: 90, ig_reels_avg_watch_time: 15000 } });
  const { renderId } = await fakeRenderAndQc(db, id, sent.versionId);
  db.run("UPDATE renders SET duration_s = 60, created_at = '2030-01-01T00:00:00Z' WHERE id = ?", renderId);
  const v = whyViews(db).videos.find((x) => x.contentId === id);
  assert.deepEqual([v.platforms.instagram.avgS, v.platforms.instagram.share], [15, null]);
  assert.equal(v.verdict.key, 'early');
  assert.match(v.verdict.text, /length/, 'it says what is missing, not "only views"');
  db.run('UPDATE approvals SET render_id = NULL WHERE version_id = ?', sent.versionId);
  assert.equal(whyViews(db).videos.find((x) => x.contentId === id).platforms.instagram.share, null, 'the approved film is not on record: the other 60 s render is not taken for it');
  db.run('DELETE FROM renders WHERE id = ?', sent.renderId);
  assert.equal(whyViews(db).videos.find((x) => x.contentId === id).platforms.instagram.share, 0.25, 'with one finished film of that version there is nothing to mix up: it is the one that went out');
  // The nightly clean-up takes the file of an old film away, not the film: with two of them nobody knows which one was posted.
  const old = await fakeRenderAndQc(db, id, sent.versionId);
  db.run("UPDATE renders SET duration_s = 30, status = 'pruned' WHERE id = ?", old.renderId);
  assert.equal(whyViews(db).videos.find((x) => x.contentId === id).platforms.instagram.share, null, 'a 30 s film cleaned away and a 60 s one: the length is not known');
  db.run('DELETE FROM renders WHERE id = ?', renderId);
  assert.equal(whyViews(db).videos.find((x) => x.contentId === id).platforms.instagram.share, 0.5, 'only the cleaned one: its length is still known');
});

test('each platform says when its newest VIEWS reading was taken (the video page shows "updated 2 hours ago"); no reading means null', async () => {
  const db = freshDb('why-views-at');
  try {
    const settings = settingsFor(db, {});
    const id = await published(db, settings, { title: 'A video with readings', mode: 'none', tts: 'upload', duration: 40, at: '2026-11-13T08:00:00Z', posts: { youtube: { views: 10 }, instagram: { views: 5 }, facebook: {} } });
    // a newer reading on YouTube only
    const yt = db.get("SELECT id FROM posts WHERE content_id = ? AND platform = 'youtube'", id).id;
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'youtube', 'views', 12, '2026-11-14T05:34:00Z', 30, 'test', 'api')", yt);
    // a NEWER reading of another number (likes) must not make the views look fresher than they are
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'youtube', 'likes', 4, '2026-11-14T07:59:00Z', 30, 'test', 'api')", yt);
    const v = whyViews(db).videos.find((x) => x.contentId === id);
    assert.equal(v.platforms.youtube.at, '2026-11-14T05:34:00Z', 'the newest views observation of that post, not a later likes reading');
    assert.equal(v.platforms.youtube.views, 12);
    assert.equal(v.platforms.instagram.at, '2026-11-13T08:00:00Z');
    assert.equal(v.platforms.facebook.at, null, 'a post with no reading yet');
    assert.equal(v.platforms.facebook.views, null);
  } finally {
    db.close();
  }
});

// 5 Dec perf: Today asks /api/brief and /api/my-videos back to back and each read the whole history again (~30 ms each).
// The result is kept until anything is written: a write on this connection or a commit by another one starts afresh.
test('the result is reused while nothing was written, and read again after any write here or by another connection', async () => {
  const db = freshDb('why-views-reuse');
  try {
    const settings = settingsFor(db, {});
    const id = await published(db, settings, { title: 'Reused', mode: 'none', tts: 'upload', duration: 40, at: '2026-11-13T08:00:00Z', posts: { youtube: { views: 10 } } });
    const first = whyViews(db);
    assert.equal(whyViews(db), first, 'nothing written: the same result');
    assert.ok(Object.isFrozen(first) && Object.isFrozen(first.videos) && Object.isFrozen(first.videos[0].verdict), 'the kept result cannot be changed by a caller');
    assert.throws(() => first.videos.push({}), TypeError);
    const yt = db.get("SELECT id FROM posts WHERE content_id = ? AND platform = 'youtube'", id).id;
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'youtube', 'views', 11, '2026-11-14T05:34:00Z', 30, 'test', 'api')", yt);
    const second = whyViews(db);
    assert.notEqual(second, first);
    assert.equal(second.videos[0].platforms.youtube.views, 11, 'a write on this connection is seen');
    const other = new DatabaseSync(db.raw.location());
    try {
      other.prepare("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, 'youtube', 'views', 12, '2026-11-15T05:34:00Z', 54, 'test', 'api')").run(yt);
    } finally {
      other.close();
    }
    assert.equal(whyViews(db).videos[0].platforms.youtube.views, 12, 'a commit by another connection (the worker) is seen');
    assert.notEqual(whyViews(db, { rules: { ...WHY, minGroup: 1 } }), whyViews(db, { rules: { ...WHY, minGroup: 1 } }), 'other rules are never reused');
  } finally {
    db.close();
  }
});

test('each platform says how old the watching numbers are (the ones its verdict is read from), not how old the views are', async () => {
  const db = freshDb('why-views-watch-at');
  try {
    const settings = settingsFor(db, {});
    const id = await published(db, settings, { title: 'Old watch numbers, new views', mode: 'none', tts: 'upload', duration: 40, at: '2026-11-13T08:00:00Z',
      posts: { youtube: { views: 10, stayedToWatchPct: 40 }, instagram: { views: 5, reels_skip_rate: 70, ig_reels_avg_watch_time: 9000 }, facebook: { views: 2 } } });
    const post = (platform) => db.get('SELECT id FROM posts WHERE content_id = ? AND platform = ?', id, platform).id;
    const add = (platform, metric, value, at) => db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 30, 'test', 'api')", post(platform), platform, metric, value, at);
    add('youtube', 'views', 99, '2026-11-20T08:00:00Z');
    add('instagram', 'reels_skip_rate', 66, '2026-11-15T08:00:00Z'); // the skip rate was read again, the watch time was not
    const { platforms } = whyViews(db).videos.find((v) => v.contentId === id);
    assert.equal(platforms.youtube.watchAt, '2026-11-13T08:00:00Z', 'a newer views reading does not make stayed-to-watch newer');
    assert.equal(platforms.instagram.watchAt, '2026-11-13T08:00:00Z', 'the oldest of the numbers in use: never younger than it is');
    assert.equal(platforms.facebook.watchAt, null, 'no watching number: no age');
  } finally {
    db.close();
  }
});
