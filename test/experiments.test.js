// Editor plan Phase 4.3, then the quality plan's part 5: which variant of an experiment did better, said only when
// public/v5/core/claim.js allows it (eight videos a side, a clear difference), with each video counted once and a skip
// rate read the right way round (lower is better).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { claim } from '../public/v5/core/claim.js';
import { analyzeExperiment, compareSides, createExperiment, dashboardSummary } from '../src/analytics/learning.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId, nowIso } from '../src/core/util.js';

const eight = (from, step = 1) => Array.from({ length: 8 }, (_, i) => from + i * step);

test('a side leads only with eight videos each and a clear difference; for a skip rate lower is better', () => {
  assert.equal(claim(eight(30), eight(45)).leader, 1);
  assert.equal(claim(eight(45), eight(30)).leader, 0);
  assert.equal(claim(eight(40), eight(40)).leader, null);
  assert.equal(claim(eight(40), eight(20), { lower: true }).leader, 1, 'fewer skips win');
  assert.deepEqual([claim(eight(30).slice(1), eight(45)).leader, claim(eight(30).slice(1), eight(45)).reason], [null, 'few']);
  const first = claim(eight(1), eight(3));
  for (let i = 0; i < 50; i += 1) Math.random(); // whatever else ran in between
  assert.deepEqual(claim(eight(1), eight(3)), first, 'seeded: the same numbers, the same answer');
});

const post = (variant, rate, raw) => ({ platform: 'youtube', series: 's', experiment: { variant }, calc: { shares_per_1k_views: rate }, raw });

test('a video with few views is not counted for a rate, and one video that took off cannot decide an experiment', () => {
  // Side b: one video at 100 shares per 1,000 views from 10,000 viewers, seven at 10. Side a: eight at 20. Pooling every
  // viewer would make b the winner; its typical video is not.
  const posts = [
    ...Array.from({ length: 8 }, () => post('a', 20, { shares: 2, views: 100 })),
    post('b', 100, { shares: 1000, views: 10000 }),
    ...Array.from({ length: 7 }, () => post('b', 10, { shares: 1, views: 100 })),
    post('b', 500, { shares: 10, views: 20 }), // 10 shares from 20 views is not 500 per 1,000
  ];
  const r = compareSides(posts, { variants: ['a', 'b'], need: 8, atHours: 72, metricOn: () => 'shares_per_1k_views' }).youtube;
  assert.deepEqual(r.arms.map((a) => [a.n, a.median]), [[8, 20], [8, 10]]);
  assert.equal(r.excluded.exposure, 1);
  assert.match(r.verdict.text, /^"a" did better on shares per 1,000 views/);
});

/** A published post in an experiment, with its numbers 72 h after posting. */
function published(db, settings, experimentId, variant, platform, values) {
  const item = createContentItem(db, { title: `Video ${variant}`, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, { ...packageFromIdea(getIdea('token-basics'), settings), experiment: { id: experimentId, variable: 'test', variant } }, { createdBy: 'test' });
  const render = newId('rnd');
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, created_at) VALUES (?, ?, ?, 'succeeded', 40, ?)", render, item.id, v.id, nowIso());
  const approval = newId('apr');
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', '[]', ?)", approval, item.id, v.id, render, nowIso());
  const id = newId('pst');
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'published', 'api', ?, ?, ?)", id, item.id, platform, v.id, approval, nowIso(), nowIso(), nowIso());
  for (const [metric, value] of Object.entries(values)) db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, source) VALUES (?, ?, ?, ?, ?, 72, 'api')", id, platform, metric, value, nowIso());
}

test('an experiment: the variant that did better is named with both numbers; a skip rate the right way round; too few is too few', () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db);
    const hook = createExperiment(db, { name: 'Hook', hypothesis: 'A question hook keeps more viewers', variable: 'hook_angle', variants: ['statement', 'question'], primary_metric: 'avg_view_pct' });
    [38, 40, 41, 39, 37, 42, 40, 39].forEach((x) => published(db, settings, hook.id, 'statement', 'youtube', { averageViewPercentage: x, views: 300 }));
    [52, 55, 50, 54, 51, 53, 56, 52].forEach((x) => published(db, settings, hook.id, 'question', 'youtube', { averageViewPercentage: x, views: 300 }));
    const r = analyzeExperiment(db, hook.id).platforms.youtube;
    assert.equal(r.verdict.label, 'directional');
    assert.ok(r.pBetter > 0.95);
    assert.match(r.verdict.text, /^"question" did better on share of the video watched: typical video \d+% against \d+% \(8 and 8 videos\)\./);
    // Instagram skip rate: fewer skips is better (it used to name the variant with more skips as ahead).
    const skips = createExperiment(db, { name: 'Opening', hypothesis: 'Opening on the screen keeps more', variable: 'opening_visual', variants: ['face', 'screen'], primary_metric: 'skip_rate' });
    [40, 42, 41, 43, 44, 39, 40, 42].forEach((x) => published(db, settings, skips.id, 'face', 'instagram', { reels_skip_rate: x, views: 500 }));
    [25, 27, 24, 26, 28, 23, 25, 27].forEach((x) => published(db, settings, skips.id, 'screen', 'instagram', { reels_skip_rate: x, views: 500 }));
    const s = analyzeExperiment(db, skips.id).platforms.instagram;
    assert.match(s.verdict.text, /^"screen" did better on skips in the first 3 s \(lower is better\)/);
    // Three videos a side is not enough (eight are needed): no verdict either way.
    const few = createExperiment(db, { name: 'Few', hypothesis: 'x', variable: 'duration', variants: ['short', 'long'], primary_metric: 'avg_view_pct' });
    [30, 31, 32].forEach((x) => published(db, settings, few.id, 'short', 'facebook', { fb_reels_avg_watch_time: x * 400 }));
    [50, 51, 52].forEach((x) => published(db, settings, few.id, 'long', 'facebook', { fb_reels_avg_watch_time: x * 400 }));
    const f = analyzeExperiment(db, few.id).platforms.facebook;
    assert.equal(f.verdict.label, 'insufficient', 'Facebook is read too, and three a side is too few');
    assert.equal(f.pBetter, null);
    // A skip rate without its views cannot be weighed: those videos do not count toward "enough".
    const noViews = createExperiment(db, { name: 'No views', hypothesis: 'x', variable: 'cta_type', variants: ['a', 'b'], primary_metric: 'skip_rate' });
    [40, 42, 41, 43, 44, 39, 40, 42].forEach((x, i) => published(db, settings, noViews.id, 'a', 'instagram', i < 7 ? { reels_skip_rate: x, views: 500 } : { reels_skip_rate: x }));
    [25, 27, 24, 26, 28, 23, 25, 27].forEach((x) => published(db, settings, noViews.id, 'b', 'instagram', { reels_skip_rate: x, views: 500 }));
    const n = analyzeExperiment(db, noViews.id).platforms.instagram;
    assert.equal(n.verdict.label, 'insufficient');
    assert.match(n.verdict.text, /\(a: 7, b: 8\)/);
    // Asked for one video a side, it still needs two.
    assert.equal(createExperiment(db, { name: 'One', hypothesis: 'x', variable: 'duration', variants: ['a', 'b'], primary_metric: 'avg_view_pct', min_posts_per_arm: 1 }).min_posts_per_arm, 2);
  } finally {
    db.close();
  }
});

test('a new experiment takes exactly two different sides', () => {
  const db = freshDb();
  const make = (variants) => createExperiment(db, { name: 'Sides', hypothesis: 'x', variable: 'duration', variants, primary_metric: 'avg_view_pct' });
  for (const variants of [['a'], ['a', 'b', 'c'], ['a', ' a '], ['a', ''], 'a,b']) assert.throws(() => make(variants), /exactly two different sides/, JSON.stringify(variants));
  assert.equal(make([' short ', 'long']).variants_json, '["short","long"]');
});

const orders = (xs) => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders(xs.filter((_, j) => j !== i)).map((rest) => [x, ...rest])));
const sided = (variant, views) => views.map((v) => ({ platform: 'youtube', series: 's', experiment: { variant }, calc: {}, raw: { views: v } }));
const compare = (posts, variants) => compareSides(posts, { variants, need: 8, atHours: 72, metricOn: () => 'views' }).youtube;

test('three or four sides: each side keeps its own number, no leader and no percentage, whatever the order', () => {
  const posts = [...sided('A', [90, 90, 90, 90, 90]), ...sided('B', [180, 180, 180, 180, 180]), ...sided('C', [400, 400, 400, 400, 400]), ...sided('D', [10, 10])];
  for (const variants of [...orders(['A', 'B', 'C']), ...orders(['A', 'B', 'C', 'D'])]) {
    const r = compare(posts, variants);
    const median = Object.fromEntries(r.arms.map((a) => [a.variant, a.median]));
    assert.deepEqual([median.A, median.B, median.C], [90, 180, 400]);
    assert.deepEqual([r.verdict.label, r.pBetter, r.interval], ['many_sides', null, null]);
    assert.doesNotMatch(r.verdict.text, /%|likely/);
    assert.match(r.verdict.text, new RegExp(`${variants.length} sides`));
  }
});

test('two sides: written the other way round, the same side leads with the same chance and the same interval', () => {
  let seed = 11;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let round = 0; round < 25; round += 1) {
    const some = (n, base) => Array.from({ length: n }, () => Math.round(base * (0.5 + next())));
    const posts = [...sided('A', some(8 + (round % 3), 100)), ...sided('B', some(9, 100 + round * 6))];
    const [ab, ba] = [compare(posts, ['A', 'B']), compare(posts, ['B', 'A'])];
    assert.equal(ba.verdict.label, ab.verdict.label);
    assert.ok(Math.abs(ab.pBetter + ba.pBetter - 1) < 1e-9, `${ab.pBetter} and ${ba.pBetter}`);
    assert.deepEqual([ba.interval.low, ba.interval.high, ba.interval.point], [-ab.interval.high, -ab.interval.low, -ab.interval.point].map((x) => x + 0));
  }
});

test('a result kept by an older version for three sides is told without its leader; the row itself stays as it was', () => {
  const db = freshDb();
  const arms = ['A', 'B', 'C'].map((variant, i) => ({ variant, n: 5, median: 90 * (i + 1) }));
  const old = JSON.stringify({ metric: 'views', platforms: { youtube: { metric: 'views', arms, interval: { low: 1, high: 2, point: 1 }, pBetter: 1, verdict: { label: 'directional', text: '"B" is likely better on views: 100% likely' }, confounders: [] } } });
  const settings = settingsFor(db);
  db.run(`INSERT INTO experiments (id, name, hypothesis, variable, variants_json, primary_metric, compare_at_hours, min_posts_per_arm, status, result_json, created_at, updated_at)
    VALUES ('exp_3', 'Three', 'x', 'duration', '["A","B","C"]', 'views', 72, 4, 'stopped', ?, ?, ?)`, old, nowIso(), nowIso());
  ['A', 'B', 'C'].forEach((variant, i) => [1, 2, 3].forEach((n) => published(db, settings, 'exp_3', variant, 'youtube', { views: 90 * (i + 1) + n })));
  const { youtube } = dashboardSummary(db, settings).experiments[0].result.platforms;
  assert.deepEqual([youtube.verdict.label, youtube.pBetter, youtube.interval, youtube.arms.length], ['many_sides', null, null, 3]);
  assert.equal(db.get('SELECT result_json FROM experiments').result_json, old);
});

test('the middle value, the count, the interval and the chance come from the same posts; those left out are counted in one sentence', () => {
  const skips = (variant, n, rate, views) => Array.from({ length: n }, () => ({ platform: 'instagram', series: 's', experiment: { variant }, calc: { skip_rate: rate }, raw: { reels_skip_rate: rate, ...(views ? { views } : {}) } }));
  const run = (posts) => compareSides(posts, { variants: ['A', 'B'], need: 8, atHours: 24, metricOn: () => 'skip_rate' }).instagram;
  const r = run([...skips('A', 8, 25, 400), ...skips('A', 6, 95), ...skips('B', 8, 70, 400)]);
  assert.deepEqual(r.arms, [{ variant: 'A', n: 8, median: 25 }, { variant: 'B', n: 8, median: 70 }], 'was: A 95 (14)');
  assert.deepEqual(r.interval, { low: 45, high: 45, point: 45 }, 'the same side is ahead in every number');
  assert.match(r.verdict.text, /^"A" did better on skips in the first 3 s/);
  // These have the rate but no views at all, so nothing says how many it was a share of.
  assert.deepEqual([r.leftOut, r.excluded.exposure], [0, 6]);
  assert.match(r.verdict.text, /6 videos are not counted: under 100 views behind the number at about the time it was read\.$/);
  const one = run([...skips('A', 8, 25, 400), ...skips('B', 7, 70, 400), ...skips('B', 1, 70)]);
  assert.match(one.verdict.text, /\(A: 8, B: 7\)\. 1 video is not counted: under 100 views behind the number/);
  const none = run([...skips('A', 8, 25, 400), ...skips('B', 8, 70, 400)]);
  assert.deepEqual([none.leftOut, /not counted/.test(none.verdict.text)], [0, false]);
  assert.equal(run([...skips('A', 5, 25)]).excluded.exposure, 5, 'a platform whose posts all miss a number is told, not dropped');
});
