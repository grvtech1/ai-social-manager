// The scores behind the planning weights: each number is ranked among all posts that have it, ties share the middle place, an unread number is never a 0, and Trial Reels stay apart. Made-up numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { computeLearning, scorePosts } from '../src/analytics/learning-loop.js';
import { findRevisits } from '../src/research/revisit.js';
import { newId, nowIso } from '../src/core/util.js';
import { loadIdeas, seedIdeaTopics } from '../src/research/ideas.js';
import { generateCalendar } from '../src/planning/calendar.js';
import { scriptContent } from '../src/scripting/generate.js';
import { createContentItem, currentVersion } from '../src/content/store.js';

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
  assert.equal(scores([...read, instagram('savesOnly', undefined, 9)]).savesOnly, 0.9, 'the most saves of five: its shares are not known and count for nothing');
  assert.equal(scores([...read, instagram('watchedOnly', 10)]).watchedOnly, 0.1, 'the lowest of five, not the best of its own kind');
});

test('saves and shares each have a place of their own: weak posts typed with saves only are not the best of their own kind', () => {
  const strong = [20, 22, 24, 26, 28, 30].map((saved, i) => instagram(`strong${i}`, undefined, saved, 5 + i));
  const s = scores([...strong, ...[1, 2, 3, 4].map((saved) => instagram(`weak${saved}`, undefined, saved))]);
  assert.equal(s.weak4, 0.35, 'was 0.88: the best of four posts without shares');
  assert.ok(Math.abs(s.strong5 - (0.95 + 5.5 / 6) / 2) < 1e-9, 'the middle of its two places');
});

test('a number that fewer than 4 posts have is left out of the score; 0.5 only when nothing is left', () => {
  const s = scores([...[10, 20, 30, 40, 50, 60, 70, 80].map((watched) => youtube(`typed${watched}`, watched)), youtube('full90', 90, 9), youtube('full92', 92, 1)]);
  assert.deepEqual([s.full90, s.full92, s.typed80], [0.85, 0.95, 0.75]);
  assert.deepEqual(scores([youtube('a', 90), youtube('b', 10)]), { a: 0.5, b: 0.5 });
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

test('equal results leave the plan alone: weight 1.00; a real difference still counts', () => {
  const db = freshDb('learning-ties');
  const settings = settingsFor(db, { analytics: { minPostsForComparison: 5 } });
  for (let i = 0; i < 8; i += 1) published(db, { series: 'one', angle: 'question', watched: 58, shares: 2 });
  assert.deepEqual(computeLearning(db, settings).seriesWeights, { one: 1 }, 'was 0.63');
  for (let i = 0; i < 8; i += 1) published(db, { series: 'two', angle: 'outcome', watched: 58, shares: 2 });
  const even = computeLearning(db, settings);
  assert.deepEqual(even.seriesWeights, { one: 1, two: 1 });
  for (let i = 0; i < 8; i += 1) published(db, { series: 'three', angle: 'contrast', watched: 80, shares: 9 });
  const now = computeLearning(db, settings);
  // Only 'three' is clearly apart from the other videos: half of what 'one' is held against equals it.
  assert.ok(now.seriesWeights.three > 1);
  assert.deepEqual([now.seriesWeights.one, now.seriesWeights.two], [1, 1]);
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

test('openings are counted with their scores and none is named the better one', () => {
  const db = freshDb('learning-opening');
  const settings = settingsFor(db, { analytics: { minPostsForComparison: 4 } });
  for (const watched of [40, 41, 42, 43, 44, 45, 46, 47]) published(db, { series: 'typed', angle: 'question', watched });
  for (const watched of [80, 81, 82, 83, 84, 85, 86, 87]) published(db, { series: 'full', angle: 'outcome', watched, shares: 5 });
  published(db, { series: 'full', angle: 'outcome', watched: 10 });
  const state = computeLearning(db, settings);
  assert.deepEqual(state.hooks.map((h) => [h.name, h.n]), [['outcome', 9], ['question', 8]]);
  assert.ok(!('preferredHookAngle' in state));
  assert.ok(state.seriesWeights.full > 1 && state.seriesWeights.typed < 1);
});

test('a preferred opening stored before this change moves neither the calendar nor a script', async () => {
  const planned = async (state) => {
    const db = freshDb();
    const settings = settingsFor(db);
    seedIdeaTopics(db, settings);
    if (state) db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)', 'learning_state', JSON.stringify(state), nowIso());
    generateCalendar(db, settings, { startDate: '2026-10-03', days: 10 });
    const hooks = db.all('SELECT * FROM calendar_slots ORDER BY date, slot_index').map((s) => s.hook);
    const topic = db.get("SELECT * FROM topics WHERE idea_id IS NOT NULL ORDER BY idea_id LIMIT 1");
    const { id } = createContentItem(db, { title: topic.title, series: topic.series, pillar: topic.pillar, topicId: topic.id });
    await scriptContent({ db, secrets: {}, settings, contentId: id });
    return { hooks, opening: currentVersion(db, id).package.recommendedHook };
  };
  const plain = await planned(null);
  assert.ok(plain.hooks.some(Boolean));
  for (const angle of new Set(loadIdeas().flatMap((i) => i.hooks.map((h) => h.angle)))) {
    assert.deepEqual(await planned({ seriesWeights: {}, preferredHookAngle: angle }), plain, angle);
  }
});
