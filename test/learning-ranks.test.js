// The scores behind the planning weights: each number is ranked among all posts that have it, ties share the middle place, an unread number is never a 0, and Trial Reels stay apart. Made-up numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { computeLearning, scorePosts } from '../src/analytics/learning-loop.js';
import { findRevisits } from '../src/research/revisit.js';
import { newId, nowIso } from '../src/core/util.js';

const youtube = (id, watched, shares, extra = {}) => ({ id, platform: 'youtube', calc: { avg_view_pct: watched, shares_per_1k_views: shares }, ...extra });
const instagram = (id, watched, saved, shares, extra = {}) => ({ id, platform: 'instagram', calc: { avg_view_pct: watched, saved_per_1k_reach: saved, shares_per_1k_reach: shares }, ...extra });
const scores = (posts) => Object.fromEntries(scorePosts(posts).map((p) => [p.id, p.score]));

test('ties share the middle rank: equal posts are all 0.5, two at the top stand between the two places', () => {
  assert.deepEqual(scores(['a', 'b', 'c', 'd', 'e'].map((id) => youtube(id, 58, 2))), { a: 0.5, b: 0.5, c: 0.5, d: 0.5, e: 0.5 });
  assert.deepEqual(scores([youtube('low', 10), youtube('mid', 20), youtube('top1', 30), youtube('top2', 30)]), { low: 0.125, mid: 0.375, top1: 0.75, top2: 0.75 });
  assert.deepEqual(scores([youtube('a', 90, 9), youtube('b', 50, 5), youtube('c', 10, 1)]), { a: 0.5, b: 0.5, c: 0.5 }, 'fewer than 4 posts say nothing');
});

test('an unread post changes nothing for the posts that were read; a post with one number is ranked by it among all that have it', () => {
  const read = [instagram('a', 40, 2, 4), instagram('b', 50, 3, 5), instagram('c', 60, 1, 1), instagram('d', 70, 0, 0)];
  const before = scores(read);
  assert.ok(Math.abs(before.d - (0.6 * 0.875 + 0.4 * 0.125)) < 1e-9, 'a real 0 is a number, and here the lowest');
  assert.deepEqual(scores([...read, instagram('unread')]), before, 'no number at all: no score, and no place in the row');
  const { savesOnly, ...rest } = scores([...read, instagram('savesOnly', undefined, 9)]);
  assert.deepEqual(rest, before, 'saves alone are not set against saves and shares together');
  assert.equal(savesOnly, 0.5, 'alone with its kind of spread');
  assert.equal(scores([...read, instagram('watchedOnly', 10)]).watchedOnly, 0.1, 'the lowest of five, not the best of its own kind');
});

test('Trial Reels do not move the scores of normal ones', () => {
  const normal = [instagram('a', 40, 2, 4), instagram('b', 50, 3, 5), instagram('c', 60, 4, 6), instagram('d', 70, 5, 7)];
  assert.deepEqual(scores([...normal, instagram('t', 90, 9, 9, { trial: 'MANUAL' }), instagram('u', 5, 0, 0, { trial: 'SS_PERFORMANCE' })]), scores(normal));
});

/** A published YouTube Short with its series, its opening's angle and its numbers at 72 h. */
function published(db, { series, angle, watched, shares, title = 'Made up', daysAgo = 0 }) {
  const [item, version, post] = [newId('cnt'), newId('ver'), newId('post')];
  const at = new Date(Date.parse(nowIso()) - daysAgo * 86_400_000).toISOString();
  db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, ?, ?, 'tutorial', 'published', ?, ?)", item, title, series, at, at);
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, 'h', 'test', ?)", version, item, JSON.stringify({ topic: { series }, recommendedHook: 0, hooks: [{ angle }] }), at);
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at)
    VALUES (?, ?, 'youtube', ?, 'apr', 'published', 'publish', ?, ?, ?)`, post, item, version, at, at, at);
  for (const [metric, value] of Object.entries({ views: 1000, averageViewPercentage: watched, shares })) {
    if (value === undefined) continue;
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

test('a weak post typed without its shares is never a winner: no "Part 2" idea for it, only for one that did well', () => {
  const db = freshDb('learning-part2');
  const settings = settingsFor(db, { analytics: { minPostsForComparison: 4 } });
  for (const watched of [60, 65, 70, 75, 80, 82, 85, 90]) published(db, { series: 'full', angle: 'outcome', watched, shares: watched / 10, title: `Full ${watched}`, daysAgo: 60 });
  for (const watched of [20, 10]) published(db, { series: 'typed', angle: 'question', watched, title: `Typed ${watched}`, daysAgo: 60 });
  const ideas = findRevisits(db, settings).suggested;
  assert.deepEqual(ideas.filter((t) => t.includes('Typed')), [], 'the 20 % post scored 1.00');
  assert.ok(ideas.includes('Part 2: Full 90'));
});

test('the preferred opening is the one that held viewers, whichever numbers were typed', () => {
  const db = freshDb('learning-opening');
  const settings = settingsFor(db, { analytics: { minPostsForComparison: 4 } });
  for (const watched of [40, 41, 42, 43]) published(db, { series: 'typed', angle: 'question', watched });
  for (const watched of [80, 81, 82, 83]) published(db, { series: 'full', angle: 'outcome', watched, shares: 5 });
  published(db, { series: 'full', angle: 'outcome', watched: 10 });
  const state = computeLearning(db, settings);
  assert.equal(state.preferredHookAngle, 'outcome');
  assert.ok(state.seriesWeights.full > 1 && state.seriesWeights.typed < 1);
});
