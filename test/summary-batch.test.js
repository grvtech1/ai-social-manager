// publishedPosts (src/analytics/learning.js) reads the readings and the unavailable rows of ALL posts in a fixed number of
// statements and only the used parts of each package. Nothing here may change a returned number, so the old per-post way is
// kept below as the reference and compared with the new one on awkward data. Synthetic data only; no clock assertions.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { hookAngleOf, publishedPosts } from '../src/analytics/learning.js';
import { audienceOf } from '../src/analytics/evidence.js';
import { opensWithHook } from '../src/content/spoken-opening.js';
import { calculated } from '../src/analytics/metrics.js';
import { trialType } from '../src/analytics/post-comparison.js';
import { OPENING_LABELS, openingTypeOf } from '../src/learning/opening-type.js';
import { newId, parseJson } from '../src/core/util.js';

// ---- the old way: one snapshotAt and one unavailableFor per post, the whole package parsed ----------------------------

// (Its rule moved with the app on 29 Dec: of two readings at one moment the one saved last counts, the window's edges are rounded to 2 decimals, and
// a reading of unknown age counts at no age (it did only at age 0), and a rate needs two counts read at most a quarter of the age apart, else its bottom number is the one read nearest to the top one.
// test/reading-moments.test.js holds those rules. The data here has no typed number and no check-in label.)
// (Phase 5, Results: of two equally near readings the later collected one counts, then the one saved last; every rate also keeps the
// views or reach read close to it, which is what says how many it was a share of.)
const edgeOf = (hours, share) => Math.round(hours * share * 100) / 100;
function referenceSnapshotAt(db, postId, targetHours) {
  const rows = db.all('SELECT id, metric, value, post_age_hours, collected_at, source FROM metric_observations WHERE post_id = ? AND metric != ? ORDER BY post_age_hours, metric, id', postId, 'retention_curve');
  const out = {};
  const meta = {};
  const kept = {};
  const nearer = (a, b) => Math.abs(a.post_age_hours - targetHours) - Math.abs(b.post_age_hours - targetHours) || b.collected_at.localeCompare(a.collected_at) || b.id - a.id;
  for (const r of rows) {
    if (r.post_age_hours === null || r.post_age_hours < edgeOf(targetHours, 0.65) || r.post_age_hours > edgeOf(targetHours, 1.35)) continue;
    if (!kept[r.metric] || nearer(r, kept[r.metric]) < 0) {
      kept[r.metric] = r;
      out[r.metric] = r.value;
      meta[r.metric] = { age: r.post_age_hours, source: r.source };
    }
  }
  const bottoms = {};
  const pairs = [['reels_skip_rate', 'views'], ['averageViewPercentage', 'views'], ['ig_reels_avg_watch_time', 'views'], ['fb_reels_avg_watch_time', 'views'], ['fb_reels_avg_watch_time', 'plays'],
    ['stayedToWatchPct', 'shownInFeed'], ['stayedToWatchPct', 'views'], ['engagedViews', 'views'], ['shares', 'views'], ['subscribersGained', 'engagedViews'], ['shares', 'reach'], ['saved', 'reach'], ['follows', 'reach']];
  for (const [top, bottom] of pairs) {
    if (!meta[top] || !meta[bottom] || Math.abs(meta[top].age - meta[bottom].age) <= targetHours / 4) continue;
    let near = null;
    for (const r of rows) {
      if (r.metric !== bottom || r.post_age_hours === null || r.post_age_hours < edgeOf(targetHours, 0.65) || r.post_age_hours > edgeOf(targetHours, 1.35)) continue;
      const gap = Math.abs(r.post_age_hours - meta[top].age);
      if (!near || gap < near.gap || r.post_age_hours === near.age) near = { gap, age: r.post_age_hours, value: r.value };
    }
    bottoms[`${top}/${bottom}`] = near.gap <= targetHours / 4 ? near.value : null;
  }
  return { values: out, meta, bottoms };
}

function referencePublishedPosts(db, ageHours = 72) {
  return db
    .all(
      `SELECT p.*, c.series, c.pillar, c.title, c.sample, r.duration_s, r.tts_provider, v.package_json
       FROM posts p JOIN content_items c ON c.id = p.content_id JOIN content_versions v ON v.id = p.version_id
       LEFT JOIN approvals a ON a.id = p.approval_id LEFT JOIN renders r ON r.id = a.render_id
       WHERE p.state = 'published' ORDER BY p.published_at DESC`
    )
    .map((p) => {
      const pkg = parseJson(p.package_json, {});
      const snap = referenceSnapshotAt(db, p.id, ageHours);
      return {
        id: p.id, contentId: p.content_id, platform: p.platform, title: p.title, series: pkg.topic?.series ?? p.series, pillar: p.pillar,
        durationSeconds: p.duration_s, durationBucket: p.duration_s ? (p.duration_s < 30 ? '<30s' : p.duration_s < 45 ? '30–45s' : '45s+') : 'unknown',
        hookAngle: hookAngleOf(pkg), opening: OPENING_LABELS[openingTypeOf(pkg)], experiment: pkg.experiment ?? null, mode: p.mode, url: p.remote_url,
        hookChoice: opensWithHook(pkg) ? pkg.hookChoice ?? null : null, trial: p.platform === 'instagram' ? trialType(p.options_json) : null,
        audience: audienceOf({ platform: p.platform, options: p.options_json, mode: p.mode }),
        presenterMode: pkg.presenter?.mode ?? null, ttsProvider: p.tts_provider ?? null,
        firstLine: pkg.scenes?.[0]?.narration ?? null, ytTitle: pkg.platforms?.youtube?.title ?? null,
        publishedAt: p.published_at, raw: snap.values, rawMeta: snap.meta, bottoms: snap.bottoms, calc: calculated(p.platform, snap.values, p.duration_s, snap.bottoms), sample: Boolean(p.sample),
        unavailable: db.all('SELECT metric, reason, checked_at FROM metric_unavailable WHERE post_id = ?', p.id),
      };
    });
}

// ---- fixtures -------------------------------------------------------------------------------------------------------

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const HOUR = 3_600_000;
const STAMP = new Date(T0).toISOString();
let seq = 0;

/** A package like the app saves it: three hooks, a first scene, plus whatever `extra` adds. */
const pkgWith = (extra = {}) => ({
  topic: { series: 'ai-in-30' },
  hooks: [0, 1, 2].map((i) => ({ text: `Hook ${i}`, angle: ['outcome', 'question', 'contrast'][i], rationale: 'r' })),
  recommendedHook: 1, scenes: [{ id: 'hook', narration: 'AI se kaam aasaan hota hai' }, { id: 'two', narration: 'second' }], ...extra,
});

/**
 * One published post. `pkg` is an object (saved with JSON.stringify) and `pkgText` the raw text of the package when a test
 * needs a broken one. `readings` are { metric, value, age, source?, label? } (age null = no age), `unavailable` { metric, reason, platform? }.
 */
function addPost(db, o = {}) {
  const { platform = 'youtube', state = 'published', seconds = 35, pkg = pkgWith(), pkgText = null, readings = [], unavailable = [], publishedAt = STAMP, trial = null } = o;
  seq += 1;
  const content = newId('cnt');
  const version = newId('ver');
  const post = newId('pst');
  db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, ?, 'ai-in-30', 'tutorial', 'published', ?, ?)", content, `Title ${seq}`, STAMP, STAMP);
  db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)',
    version, content, pkgText ?? JSON.stringify(pkg), `h${seq}`, 'test', STAMP);
  let approval = null;
  if (seconds) {
    const render = newId('rnd');
    approval = newId('apr');
    db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, tts_provider, created_at) VALUES (?, ?, ?, 'succeeded', ?, '{}', 'sarvam', ?)", render, content, version, seconds, STAMP);
    db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', '[]', ?)", approval, content, version, render, STAMP);
  }
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, options_json, published_at, remote_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'api', ?, ?, ?, ?, ?)",
    post, content, platform, version, approval ?? 'apr_fake', state, trial ? JSON.stringify({ trial }) : null, publishedAt, `https://example.test/${seq}`, STAMP, STAMP);
  for (const r of readings) {
    db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      post, platform, r.metric, r.value, new Date(T0 + (r.age ?? 0) * HOUR).toISOString(), r.age, r.label ?? 'x', r.source ?? 'api');
  }
  for (const m of unavailable) {
    db.run('INSERT INTO metric_unavailable (post_id, platform, metric, reason, checked_at) VALUES (?, ?, ?, ?, ?)', post, m.platform ?? platform, m.metric, m.reason, STAMP);
  }
  return post;
}

const at = (age, values, extra = {}) => Object.entries(values).map(([metric, value]) => ({ age, metric, value, ...extra }));

/** Awkward cases in one database. */
function awkwardDb() {
  const db = freshDb();
  // no readings at all, no render
  addPost(db, { platform: 'instagram', seconds: null, readings: [] });
  // three platforms, the same readings
  for (const platform of ['youtube', 'instagram', 'facebook']) {
    addPost(db, { platform, readings: [...at(72, { views: 100, reach: 900, saved: 4, shares: 2, follows: 1, plays: 80 }), ...at(24, { views: 30 })] });
  }
  // several readings of one metric at one time: different values and sources; the one saved last stays
  addPost(db, { platform: 'youtube', readings: [...at(72, { views: 100 }, { source: 'api' }), ...at(72, { views: 150 }, { source: 'manual' }), ...at(72, { views: 90 }, { source: 'api' }), ...at(72, { shares: 3, saved: 1, views: 7 })] });
  // equally far before and after the asked age (a tie in distance), then a closer one
  addPost(db, { platform: 'instagram', trial: 'SS_PERFORMANCE', readings: [...at(60, { views: 10 }), ...at(84, { views: 20 }), ...at(60, { reach: 5 }), ...at(80, { reach: 6 }), ...at(84, { reach: 7 })] });
  // readings before and after every asked age, on the edges of the +-35% window, and an age of 0
  addPost(db, { platform: 'facebook', readings: [...at(0, { views: 1 }), ...at(24 * 0.65, { views: 2 }), ...at(24 * 1.35, { views: 3 }), ...at(72 * 0.65, { views: 4 }), ...at(72 * 1.35, { views: 5 }), ...at(46.79, { shares: 6 }), ...at(97.21, { shares: 7 }), ...at(168 * 1.35, { shares: 8 }), ...at(168, { follows: 9 }), ...at(500, { follows: 10 })] });
  // a reading without an age, and retention_curve (never part of a snapshot)
  addPost(db, { platform: 'youtube', readings: [{ metric: 'views', value: 11, age: null }, ...at(72, { views: 12 }), { metric: 'retention_curve', value: 1, age: 72 }] });
  // unavailable metrics, saved out of order, one metric on two platforms
  addPost(db, { platform: 'instagram', readings: at(72, { views: 5 }), unavailable: [{ metric: 'zeta', reason: 'z' }, { metric: 'alpha', reason: 'a' }, { metric: 'mid', reason: 'm', platform: 'facebook' }, { metric: 'mid', reason: 'm2' }] });
  addPost(db, { platform: 'facebook', readings: [], unavailable: [{ metric: 'plays', reason: 'not offered' }] });
  // broken and odd packages
  for (const pkgText of ['{"topic":{"series":"x"', '', 'not json', '[]', '5', '"text"', '{"hooks":{"1":{"angle":"z"}},"recommendedHook":"1"}']) {
    addPost(db, { platform: 'youtube', pkgText, readings: at(72, { views: 20 }), unavailable: [{ metric: 'reach', reason: 'r' }] });
  }
  // packages that use every field the post list reads
  addPost(db, { platform: 'instagram', readings: at(72, { views: 21 }), pkg: pkgWith({
    topic: { series: 'own-series' }, experiment: { id: 'exp_1', variable: 'hook', variant: 'b', n: 1.5, flag: true, none: null },
    hookChoice: { offerId: 'hk_1', chosenBy: 'owner', text: 'Hook "quoted" \\ back\nslash', contentRevision: 1, format: 'video', angle: 'result' },
    presenter: { mode: 'ai' }, generation: { method: 'manual', provider: 'recording' },
  }) });
  addPost(db, { platform: 'youtube', readings: at(72, { views: 22 }), pkg: pkgWith({ scenes: [{ narration: '  "AI" ने सब बदल दिया 🙂 \\n tab\t' }], recommendedHook: 0, presenter: { mode: 'real' }, generation: { method: 'auto', provider: 'gemini' } }) });
  addPost(db, { platform: 'youtube', readings: at(72, { views: 23 }), pkg: pkgWith({ scenes: [{ narration: 'Aap ko pata hai?' }], recommendedHook: 9, topic: null, generation: 'x', presenter: 'y' }) });
  addPost(db, { platform: 'youtube', readings: at(72, { views: 24 }), pkg: { scenes: [], hooks: [], experiment: null, hookChoice: null } });
  addPost(db, { platform: 'youtube', readings: at(72, { views: 25 }), pkg: pkgWith({ scenes: [{ narration: 42 }], hooks: [{ angle: 7 }], recommendedHook: 0 }) });
  // same time of publishing (ties in the order), and posts that are not published
  for (let i = 0; i < 4; i += 1) addPost(db, { platform: 'facebook', publishedAt: new Date(T0 + HOUR).toISOString(), readings: at(72, { views: 30 + i }) });
  addPost(db, { platform: 'youtube', state: 'draft', readings: at(72, { views: 99 }), unavailable: [{ metric: 'views', reason: 'draft' }] });
  return db;
}

/** Many posts with tie-heavy readings from a fixed seed. */
function bulkDb(n) {
  const db = freshDb();
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const metrics = ['views', 'reach', 'saved', 'shares', 'follows', 'retention_curve'];
  db.tx(() => {
    for (let i = 0; i < n; i += 1) {
      const readings = Array.from({ length: Math.floor(rnd() * 40) }, () => ({
        metric: metrics[Math.floor(rnd() * metrics.length)], value: Math.floor(rnd() * 1000), age: rnd() < 0.04 ? null : Math.floor(rnd() * 10) * 24 + (rnd() < 0.3 ? 12 : 0), source: rnd() < 0.5 ? 'api' : 'manual',
      }));
      const unavailable = Array.from({ length: Math.floor(rnd() * 4) }, (_, k) => ({ metric: `m${Math.floor(rnd() * 5)}-${k}`, reason: 'r' }));
      addPost(db, { platform: ['youtube', 'instagram', 'facebook'][i % 3], readings, unavailable, publishedAt: new Date(T0 + Math.floor(rnd() * 5) * HOUR).toISOString() });
    }
  });
  return db;
}

// ---- same output, exactly -------------------------------------------------------------------------------------------

const AGES = [undefined, 24, 72, 168, 1, 100.5, 0];

test('the post list equals the old per-post way on awkward data, for every asked age (values, order of rows and of keys)', () => {
  const db = awkwardDb();
  for (const age of AGES) {
    const expected = referencePublishedPosts(db, age);
    const actual = publishedPosts(db, age);
    assert.ok(expected.length >= 20, 'the fixture lost posts');
    assert.deepEqual(actual, expected, `age ${age}`);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), `age ${age}: same JSON text`);
  }
});

test('the post list equals the old way on 150 posts with many ties, for every asked age', () => {
  const db = bulkDb(150);
  for (const age of AGES) {
    const expected = referencePublishedPosts(db, age);
    assert.equal(expected.length, 150);
    assert.equal(JSON.stringify(publishedPosts(db, age)), JSON.stringify(expected), `age ${age}`);
  }
});

test('a database with no published post gives an empty list', () => {
  const db = freshDb();
  assert.deepEqual(publishedPosts(db, 72), []);
  addPost(db, { state: 'draft' });
  assert.deepEqual(publishedPosts(db, 72), []);
});

// ---- cost: a fixed number of statements ------------------------------------------------------------------------------

/** Statements through db.all/get/run while `fn` runs. */
function countStatements(db, fn) {
  const original = { all: db.all, get: db.get, run: db.run };
  const sqls = [];
  for (const name of Object.keys(original)) db[name] = (sql, ...args) => { sqls.push([name, sql]); return original[name](sql, ...args); };
  try {
    fn();
    return sqls;
  } finally {
    Object.assign(db, original);
  }
}

test('RED: publishedPosts runs the same number of statements for N and 2N posts, and only reads', () => {
  const run = (n) => {
    const db = bulkDb(n);
    return countStatements(db, () => publishedPosts(db, 72));
  };
  const small = run(20);
  const big = run(40);
  assert.ok(small.length > 0);
  assert.equal(big.length, small.length, `the statements grow with the posts: ${small.length} for 20 posts, ${big.length} for 40`);
  assert.deepEqual([...small, ...big].filter(([method]) => method === 'run'), [], 'the post list ran a write statement');
});
