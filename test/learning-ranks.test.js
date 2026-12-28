// The scores behind the planning weights: ties share the middle rank, an unread number is never a 0, and Trial Reels stay apart. Made-up numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { computeLearning, scorePosts } from '../src/analytics/learning-loop.js';
import { newId, nowIso } from '../src/core/util.js';

const youtube = (id, watched, shares, extra = {}) => ({ id, platform: 'youtube', calc: { avg_view_pct: watched, shares_per_1k_views: shares }, ...extra });
const instagram = (id, watched, saved, shares, extra = {}) => ({ id, platform: 'instagram', calc: { avg_view_pct: watched, saved_per_1k_reach: saved, shares_per_1k_reach: shares }, ...extra });
const scores = (posts) => Object.fromEntries(scorePosts(posts).map((p) => [p.id, p.score]));

test('ties share the middle rank: equal posts are all 0.5, two at the top stand between the two places', () => {
  assert.deepEqual(scores(['a', 'b', 'c', 'd', 'e'].map((id) => youtube(id, 58, 2))), { a: 0.5, b: 0.5, c: 0.5, d: 0.5, e: 0.5 });
  assert.deepEqual(scores([youtube('low', 10), youtube('mid', 20), youtube('top1', 30), youtube('top2', 30)]), { low: 0, mid: 1 / 3, top1: 2.5 / 3, top2: 2.5 / 3 });
  assert.deepEqual(scores([youtube('only', 90, 9)]), { only: 0.5 });
});

test('an unread post, or one with other numbers, changes nothing for the posts that were read', () => {
  const read = [instagram('a', 40, 2, 4), instagram('b', 50, 3, 5), instagram('c', 60, 1, 1)];
  const before = scores(read);
  assert.deepEqual(scores([...read, instagram('unread')]), before, 'no number at all: no score, and no place in the row');
  const { watchedOnly, savesOnly, ...rest } = scores([...read, instagram('watchedOnly', 70), instagram('savesOnly', undefined, 9)]);
  assert.deepEqual(rest, before);
  assert.deepEqual([watchedOnly, savesOnly], [0.5, 0.5], 'each is alone with its kind of numbers');
  assert.deepEqual(scores([instagram('one', undefined, 2, 4)]), { one: 0.5 });
  assert.deepEqual(scores([instagram('one', undefined, 2, 4), instagram('unread')]), { one: 0.5 }, 'was 1.0');
  assert.deepEqual(scores([instagram('zero', 10, 0, 0), instagram('some', 10, 1, 0)]), { zero: 0.3, some: 0.7 }, 'a real 0 is a number');
});

test('Trial Reels do not move the scores of normal ones', () => {
  const normal = [instagram('a', 40, 2, 4), instagram('b', 50, 3, 5)];
  assert.deepEqual(scores([...normal, instagram('t', 90, 9, 9, { trial: 'MANUAL' }), instagram('u', 5, 0, 0, { trial: 'SS_PERFORMANCE' })]), scores(normal));
});

/** A published YouTube Short with its series, its opening's angle and its numbers at 72 h. */
function published(db, { series, angle, watched, shares }) {
  const [item, version, post] = [newId('cnt'), newId('ver'), newId('post')];
  const at = nowIso();
  db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, 'Made up', ?, 'tutorial', 'published', ?, ?)", item, series, at, at);
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'h', 'test', ?)", version, item, JSON.stringify({ topic: { series }, recommendedHook: 0, hooks: [{ angle }] }), at);
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at)
    VALUES (?, ?, 'youtube', ?, 'apr', 'published', 'publish', ?, ?, ?)`, post, item, version, at, at, at);
  for (const [metric, value] of Object.entries({ views: 1000, averageViewPercentage: watched, shares })) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source) VALUES (?, 'youtube', ?, ?, ?, 72, 'api')", post, metric, value, at);
  }
}

test('equal results leave the plan alone: weight 1.00 and no opening preferred; a real difference still counts', () => {
  const db = freshDb('learning-ties');
  const settings = settingsFor(db, { analytics: { minPostsForComparison: 5 } });
  for (let i = 0; i < 5; i += 1) published(db, { series: 'one', angle: 'question', watched: 58, shares: 2 });
  assert.deepEqual(computeLearning(db, settings).seriesWeights, { one: 1 }, 'was 0.63');
  for (let i = 0; i < 5; i += 1) published(db, { series: 'two', angle: 'outcome', watched: 58, shares: 2 });
  const even = computeLearning(db, settings);
  assert.deepEqual([even.seriesWeights, even.preferredHookAngle], [{ one: 1, two: 1 }, null]);
  for (let i = 0; i < 5; i += 1) published(db, { series: 'three', angle: 'contrast', watched: 80, shares: 9 });
  const now = computeLearning(db, settings);
  assert.equal(now.preferredHookAngle, 'contrast');
  assert.ok(now.seriesWeights.three > 1 && now.seriesWeights.one < 1 && now.seriesWeights.one === now.seriesWeights.two);
});
