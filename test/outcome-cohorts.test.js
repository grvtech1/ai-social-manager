// Phase 10 E3 (video results by hook choice): the server side, RED before code (S1). Everything runs on a synthetic
// freshDb; nothing here opens live data, a browser or the network.
//
// Every test title starts with its label: "RED:" = seen failing for the right reason on the unchanged code,
// "guard (green before and after):" = passes today and must keep passing.
//
// SHAPE THIS FILE ASSUMES for `dashboardSummary(db, settings).outcomes` (the plan fixes the key and the cell fields
// { n, nRead, value, reason }, not the rest; the lead confirms or changes it, and only the helpers below know it):
//   { groups: [ { platform, windowHours: 24|72|168, trial: null|'MANUAL'|'SS_PERFORMANCE', topic: topicTypeOf key,
//                 band: durationBucket of learning.js, posts: n of the group,
//                 rows: [ { arm: 'owner'|'app'|'none', flag: null|'payoff_deleted', posts: n,
//                           cells: { views, reach, saved, shares, follows, savedPer1000 } } ] } ],
//     leftOut: n tracked posts that have no package }
//   cell = { n: posts, nRead: posts with a reading in the window, value: number|null, reason: null|code,
//            ages: the age in hours of each reading used }
//   A metric the platform never gives has NO key in `cells` (Facebook: no saved/savedPer1000; YouTube: only views, shares).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import * as comparison from '../src/analytics/post-comparison.js';
import { buildCheckIns, postComparison } from '../src/analytics/post-comparison.js';
import { dashboardSummary, publishedPosts } from '../src/analytics/learning.js';
import { snapshotAt } from '../src/analytics/collect.js';
import { topicTypeOf } from '../src/learning/topic-type.js';
import { newId } from '../src/core/util.js';

// ---- fixtures -------------------------------------------------------------------------------------------------

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const HOUR = 3_600_000;
const TARGETS = [24, 72, 168];
const nearest = age => TARGETS.reduce((a, b) => (Math.abs(b - age) < Math.abs(a - age) ? b : a));
const BAND_30_45 = '30–45s';
const BAND_UNDER_30 = '<30s';
const TOPICS = {
  concept: { pillar: 'tutorial', title: 'Tokens explained' },
  problem_fix: { pillar: 'tutorial', title: 'How to stop spam calls' },
  news: { pillar: 'news', title: 'AI news today' },
  other: { pillar: 'tutorial', title: 'Weekend plans' },
};
let seq = 0;

/** A hook record as `package_json.hookChoice` holds it (src/content/hook-answer.js hookChoiceSchema). */
const record = (chosenBy, extra = {}) => ({
  offerId: `hk_${String(++seq).padStart(12, '0')}`, chosenBy, text: 'Hook line', answerRef: null,
  contentRevision: 1, format: 'video', angle: 'result', ...extra,
});
/** A package with three offered hooks and, when `choice` is given, the recorded pick. */
const pkgWith = (choice = null, extra = {}) => ({
  hooks: [0, 1, 2].map(i => ({ text: `Hook ${i}`, angle: ['outcome', 'question', 'contrast'][i], rationale: 'r', offerId: `hk_${String(900 + i).padStart(12, '0')}` })),
  recommendedHook: 0, scenes: [{ id: 'hook', narration: 'Hook 0 and the rest.' }], ...(choice ? { hookChoice: choice } : {}), ...extra,
});
/** Readings of one age: reads(72, { views: 100, saved: 4 }). */
const reads = (age, values, extra = {}) => Object.entries(values).map(([metric, value]) => ({ age, metric, value, ...extra }));

/**
 * One published post with its version(s), optional render (the length band), readings and unavailable metrics.
 * `versions` lists packages (v1, v2 ...); the post points at `published` (index, default 0).
 */
function addPost(db, o = {}) {
  // A post counts in a window only when it has a reading there (R1 review, 20 Dec), so a post made without `readings` gets
  // one views reading at 72 h; a test that wants an unread post says `readings: []`.
  const { platform = 'instagram', topic = 'concept', seconds = 35, pkg = pkgWith(), versions = [pkg], published = 0, trial = null,
    readings = reads(72, { views: 1 }), unavailable = [], publishedAt = new Date(T0).toISOString() } = o;
  seq += 1;
  const stamp = new Date(T0).toISOString();
  const content = newId('cnt');
  const post = newId('pst');
  db.run("INSERT INTO content_items (id, title, series, pillar, state, created_at, updated_at) VALUES (?, ?, 'ai-in-30', ?, 'published', ?, ?)",
    content, `${TOPICS[topic].title} ${seq}`, TOPICS[topic].pillar, stamp, stamp);
  const ids = versions.map((p, i) => {
    const id = newId('ver');
    db.run('INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, content, i + 1, JSON.stringify(p), `h${seq}-${i}`, 'test', stamp);
    return id;
  });
  let approval = null;
  if (seconds) {
    const render = newId('rnd');
    approval = newId('apr');
    db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', ?, '{}', ?)",
      render, content, ids[published], seconds, stamp);
    db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, decision, reviewer, acknowledged_json, created_at) VALUES (?, ?, ?, ?, 'h', 'approved', 'owner', '[]', ?)",
      approval, content, ids[published], render, stamp);
  }
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, options_json, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'published', 'api', ?, ?, ?, ?)",
    post, content, platform, ids[published], approval ?? 'apr_fake', trial ? JSON.stringify({ trial }) : null, publishedAt, stamp, stamp);
  for (const r of readings) {
    db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      post, platform, r.metric, r.value, r.collectedAt ?? new Date(T0 + r.age * HOUR).toISOString(), r.age, r.label ?? `${nearest(r.age)}h`, r.source ?? 'api');
  }
  for (const m of unavailable) {
    db.run('INSERT INTO metric_unavailable (post_id, platform, metric, reason, checked_at) VALUES (?, ?, ?, ?, ?)', post, platform, m.metric, m.reason, stamp);
  }
  return post;
}

/** `dashboardSummary(...).outcomes`; the failure text names what is missing. */
function outcomesOf(db) {
  const { outcomes } = dashboardSummary(db, settingsFor(db));
  assert.ok(outcomes && Array.isArray(outcomes.groups), 'dashboardSummary has no `outcomes` with a `groups` list yet (E3 is not built)');
  return outcomes;
}
/** The one group matching `q` (window 72 and normal reels unless said). */
function groupOf(outcomes, q) {
  const want = { windowHours: 72, trial: null, ...q };
  const found = outcomes.groups.filter(g => Object.entries(want).every(([k, v]) => g[k] === v));
  assert.equal(found.length, 1, `expected exactly one group for ${JSON.stringify(want)}, found ${found.length}`);
  return found[0];
}
const armOf = (group, arm) => group.rows.find(r => r.arm === arm);
const cellOf = (group, arm, metric) => armOf(group, arm)?.cells?.[metric];
/** Only the listed fields of `actual` are compared. */
function sub(actual, expected, label = 'cell') {
  assert.ok(actual && typeof actual === 'object', `${label} is missing`);
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(actual[key], value, `${label}.${key}`);
}
/** Every key and number below `value`, depth first. */
function* walk(value, path = '') {
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      yield { path: `${path}.${key}`, key, value: inner };
      yield* walk(inner, `${path}.${key}`);
    }
  }
}

// ---- guards on the code that exists today ---------------------------------------------------------------------

test('guard (green before and after): the fixture posts read as the topic, band and platform the tests mean', () => {
  const db = freshDb();
  const ids = {
    concept: addPost(db, { topic: 'concept', seconds: 35 }), problem: addPost(db, { topic: 'problem_fix', seconds: 20 }),
    news: addPost(db, { topic: 'news', seconds: 50 }), yt: addPost(db, { platform: 'youtube', topic: 'concept', seconds: null }),
  };
  const byId = Object.fromEntries(publishedPosts(db, 72).map(p => [p.id, p]));
  assert.deepEqual([byId[ids.concept], byId[ids.problem], byId[ids.news]].map(p => topicTypeOf(p)), ['concept', 'problem_fix', 'news']);
  assert.deepEqual([byId[ids.concept], byId[ids.problem], byId[ids.news], byId[ids.yt]].map(p => p.durationBucket), [BAND_30_45, BAND_UNDER_30, '45s+', 'unknown']);
  assert.equal(byId[ids.yt].platform, 'youtube');
});

test('guard (green before and after): buildCheckIns keeps its own metric set when no set is given (no follows, no plays)', () => {
  const rows = [
    { metric: 'views', value: 100, post_age_hours: 72, snapshot_label: '72h', source: 'api' },
    { metric: 'saved', value: 4, post_age_hours: 72, snapshot_label: '72h', source: 'api' },
    { metric: 'follows', value: 7, post_age_hours: 72, snapshot_label: '72h', source: 'api' },
    { metric: 'plays', value: 40, post_age_hours: 72, snapshot_label: '72h', source: 'api' },
  ];
  const metrics = buildCheckIns(rows)[1].metrics;
  assert.deepEqual([metrics.views?.value, metrics.saved?.value], [100, 4]);
  assert.equal(metrics.follows, undefined);
  assert.equal(metrics.plays, undefined);
});

test('guard (green before and after): the summary writes nothing and calls no network', t => {
  const db = freshDb();
  addPost(db, { readings: reads(72, { views: 100, saved: 4, reach: 1000 }), pkg: pkgWith(record('owner')) });
  addPost(db, { platform: 'facebook', topic: 'news', readings: reads(72, { views: 50 }), unavailable: [{ metric: 'reach', reason: 'refused' }] });
  const calls = [];
  t.mock.method(globalThis, 'fetch', () => { calls.push('fetch'); throw new Error('the network is off in this test'); });
  const settings = settingsFor(db);
  const counts = () => Object.fromEntries(db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .map(({ name }) => [name, db.get(`SELECT COUNT(*) AS n FROM "${name}"`).n]));
  const before = counts();
  dashboardSummary(db, settings);
  assert.deepEqual(counts(), before, 'a table changed');
  assert.deepEqual(calls, []);
});

// ---- the check-in helpers E3 reuses ---------------------------------------------------------------------------

test('RED: windowFor is exported, so E3 and Compare use one window rule', () => {
  assert.equal(typeof comparison.windowFor, 'function', 'post-comparison.js does not export windowFor yet');
  assert.deepEqual(comparison.windowFor(24), [15.6, 32.4]);
  assert.deepEqual(comparison.windowFor(72), [46.8, 97.2]);
  assert.deepEqual(comparison.windowFor(168), [109.2, 226.8]);
});

test('RED: buildCheckIns reads the metrics of an optional second argument (follows, and plays for Facebook)', () => {
  const rows = [
    { metric: 'views', value: 100, post_age_hours: 72, snapshot_label: '72h', source: 'api' },
    { metric: 'follows', value: 7, post_age_hours: 72, snapshot_label: '72h', source: 'api' },
    { metric: 'plays', value: 40, post_age_hours: 72, snapshot_label: '72h', source: 'api' },
  ];
  const metrics = buildCheckIns(rows, new Set(['views', 'follows', 'plays']))[1].metrics;
  assert.deepEqual([metrics.views?.value, metrics.follows?.value, metrics.plays?.value], [100, 7, 40]);
});

// ---- cells and windows ----------------------------------------------------------------------------------------

test('RED: one group per platform, window, topic type and length band; the three hook arms sit side by side with their own numbers', () => {
  const db = freshDb();
  addPost(db, { pkg: pkgWith(record('owner')), readings: reads(72, { views: 100, saved: 4 }) });
  addPost(db, { pkg: pkgWith(record('app')), readings: reads(72, { views: 200, saved: 6 }) });
  addPost(db, { pkg: pkgWith(), readings: reads(72, { views: 300, saved: 8 }) });
  const group = groupOf(outcomesOf(db), { platform: 'instagram', topic: 'concept', band: BAND_30_45 });
  assert.equal(group.posts, 3);
  assert.deepEqual(group.rows.map(r => r.arm).toSorted(), ['app', 'none', 'owner']);
  sub(cellOf(group, 'owner', 'views'), { n: 1, nRead: 1, value: 100, reason: null }, 'owner views');
  sub(cellOf(group, 'app', 'views'), { n: 1, nRead: 1, value: 200, reason: null }, 'app views');
  sub(cellOf(group, 'none', 'saved'), { n: 1, nRead: 1, value: 8, reason: null }, 'none saved');
});

test('RED: reach missing, reach 0 and 0 saves are three different things, never NaN, never merged', () => {
  const db = freshDb();
  addPost(db, { topic: 'concept', readings: reads(72, { views: 100, saved: 12 }) });
  addPost(db, { topic: 'problem_fix', readings: reads(72, { views: 100, saved: 5, reach: 0 }) });
  addPost(db, { topic: 'news', readings: reads(72, { views: 100, saved: 0, reach: 1000 }) });
  const o = outcomesOf(db);
  const missing = groupOf(o, { topic: 'concept' });
  sub(cellOf(missing, 'none', 'reach'), { nRead: 0, value: null, reason: 'no_number' }, 'reach not read');
  sub(cellOf(missing, 'none', 'saved'), { nRead: 1, value: 12, reason: null }, 'saves with no reach');
  sub(cellOf(missing, 'none', 'savedPer1000'), { value: null, reason: 'no_number' }, 'rate with no reach');
  const zeroReach = groupOf(o, { topic: 'problem_fix' });
  sub(cellOf(zeroReach, 'none', 'reach'), { nRead: 1, value: 0, reason: null }, 'a read zero reach');
  sub(cellOf(zeroReach, 'none', 'savedPer1000'), { value: null, reason: 'zero_reach' }, 'rate over zero reach');
  const zeroSaves = groupOf(o, { topic: 'news' });
  sub(cellOf(zeroSaves, 'none', 'saved'), { nRead: 1, value: 0, reason: null }, 'a read zero saves');
  sub(cellOf(zeroSaves, 'none', 'savedPer1000'), { value: 0, reason: null }, 'a real zero rate');
  for (const { path, value } of walk(o)) {
    if (typeof value === 'number') assert.ok(Number.isFinite(value), `${path} is ${value}`);
  }
});

test('RED: a 24 h reading counts from 15.6 h to 32.4 h inclusive and keeps its age; 32.5 h is out; a 24 h number never fills a 72 h gap', () => {
  const db = freshDb();
  addPost(db, { topic: 'concept', readings: reads(15.6, { views: 10 }, { label: '24h' }) });
  addPost(db, { topic: 'problem_fix', readings: reads(32.4, { views: 20 }, { label: '24h' }) });
  addPost(db, { topic: 'news', readings: reads(32.5, { views: 40 }, { label: '24h' }) });
  const o = outcomesOf(db);
  const first = { windowHours: 24 };
  sub(cellOf(groupOf(o, { ...first, topic: 'concept' }), 'none', 'views'), { n: 1, nRead: 1, value: 10, ages: [15.6] }, '15.6 h');
  sub(cellOf(groupOf(o, { ...first, topic: 'problem_fix' }), 'none', 'views'), { n: 1, nRead: 1, value: 20, ages: [32.4] }, '32.4 h');
  // Since the R1 review (20 Dec) a post with no reading in a window is not in that window at all: 32.5 h is in no group,
  // and no 24 h number appears as a 72 h group.
  assert.deepEqual(o.groups.filter(g => g.topic === 'news'), [], '32.5 h is a reading in no window');
  assert.deepEqual(o.groups.filter(g => g.windowHours !== 24), [], 'a 24 h number never fills a 72 h or 7-day gap');
});

/** Two posts whose two readings in the 24 h window differ between Compare (buildCheckIns) and snapshotAt. */
function tieFixture(db) {
  const manual = addPost(db, { topic: 'concept', readings: [
    ...reads(24, { views: 111 }, { label: '24h', source: 'api', collectedAt: '2026-12-02T10:00:00.000Z' }),
    ...reads(30, { views: 222 }, { label: '24h', source: 'manual_form', collectedAt: '2026-12-02T16:00:00.000Z' }),
  ] });
  const equal = addPost(db, { topic: 'problem_fix', readings: [
    ...reads(20, { views: 333 }, { label: '24h', collectedAt: '2026-12-02T06:00:00.000Z' }),
    ...reads(28, { views: 444 }, { label: '24h', collectedAt: '2026-12-02T14:00:00.000Z' }),
  ] });
  const filler = addPost(db, { topic: 'news', readings: reads(24, { views: 1 }, { label: '24h' }) });
  return { manual, equal, filler };
}
const comparePick = (db, post, other) => postComparison(db, post, other).checkIns[0].a.views?.value;

// Until Phase 5 (Results) Compare and snapshotAt answered these two differently (111 and 333 for the latter). One rule now:
// what he typed first, else the nearest, then the latest collected. The two fixtures stay as the cross-reader cases.
test('the two tie fixtures read the same on Compare, in the learning and in the post list', () => {
  const db = freshDb();
  const { manual, equal, filler } = tieFixture(db);
  for (const [post, expected] of [[manual, 222], [equal, 444]]) {
    assert.equal(comparePick(db, post, filler), expected);
    assert.equal(snapshotAt(db, post, 24).values.views, expected);
    assert.equal(publishedPosts(db, 24).find(p => p.id === post).raw.views, expected);
  }
});

test('RED: E3 takes the reading the Compare screen shows (manual over automated, then the newest of two equally near), not the snapshotAt one', () => {
  const db = freshDb();
  const { manual, equal, filler } = tieFixture(db);
  const o = outcomesOf(db);
  const first = { windowHours: 24 };
  sub(cellOf(groupOf(o, { ...first, topic: 'concept' }), 'none', 'views'), { value: comparePick(db, manual, filler), ages: [30] }, 'manual over automated');
  sub(cellOf(groupOf(o, { ...first, topic: 'problem_fix' }), 'none', 'views'), { value: comparePick(db, equal, filler), ages: [28] }, 'two equally near');
});

// ---- groups and hard separators -------------------------------------------------------------------------------

test('RED: a hook row never sits next to a row from another topic type or length band', () => {
  const db = freshDb();
  const own = () => pkgWith(record('owner'));
  addPost(db, { topic: 'concept', seconds: 35, pkg: own() });
  addPost(db, { topic: 'concept', seconds: 35, pkg: pkgWith(record('app')) });
  addPost(db, { topic: 'concept', seconds: 20, pkg: own() });
  addPost(db, { topic: 'problem_fix', seconds: 35, pkg: own() });
  const groups = outcomesOf(db).groups.filter(g => g.windowHours === 72 && g.platform === 'instagram');
  assert.equal(groups.length, 3);
  assert.equal(new Set(groups.map(g => `${g.topic}|${g.band}`)).size, 3);
  const both = groups.find(g => g.topic === 'concept' && g.band === BAND_30_45);
  assert.deepEqual(both.rows.map(r => [r.arm, r.posts]).toSorted(), [['app', 1], ['owner', 1]]);
  for (const g of groups.filter(x => x !== both)) assert.deepEqual(g.rows.map(r => [r.arm, r.posts]), [['owner', 1]]);
  for (const g of groups) assert.equal(g.rows.reduce((sum, r) => sum + r.posts, 0), g.posts);
});

test('RED: two platforms with the same topic and hook make two groups, and no pooled total exists anywhere', () => {
  const db = freshDb();
  for (const platform of ['instagram', 'youtube']) addPost(db, { platform, pkg: pkgWith(record('owner')), readings: reads(72, { views: 100 }) });
  const o = outcomesOf(db);
  const groups = o.groups.filter(g => g.windowHours === 72);
  assert.deepEqual(groups.map(g => g.platform).toSorted(), ['instagram', 'youtube']);
  for (const g of groups) assert.deepEqual([g.posts, g.rows.map(r => r.arm)], [1, ['owner']]);
  for (const { path, key } of walk(o)) assert.doesNotMatch(key, /^(total|totals|pooled|combined|all)$/i, path);
});

test('RED: trial reels (MANUAL, SS_PERFORMANCE) are their own Instagram groups, never pooled with normal reels or each other', () => {
  const db = freshDb();
  addPost(db, { readings: reads(72, { views: 100 }) });
  addPost(db, { trial: 'MANUAL', readings: reads(72, { views: 200 }) });
  addPost(db, { trial: 'SS_PERFORMANCE', readings: reads(72, { views: 300 }) });
  addPost(db, { platform: 'youtube', trial: 'MANUAL', readings: reads(72, { views: 400 }) });
  const o = outcomesOf(db);
  const ig = o.groups.filter(g => g.windowHours === 72 && g.platform === 'instagram');
  assert.deepEqual(ig.map(g => g.trial ?? 'normal').toSorted(), ['MANUAL', 'SS_PERFORMANCE', 'normal']);
  for (const g of ig) assert.equal(g.posts, 1);
  sub(cellOf(groupOf(o, { platform: 'instagram', trial: 'MANUAL' }), 'none', 'views'), { value: 200 }, 'trial views');
  sub(cellOf(groupOf(o, { platform: 'youtube' }), 'none', 'views'), { value: 400 }, 'youtube ignores the trial label');
});

test('each post in the summary names its topic kind and its trial label, so Results can compare kinds without the trial reels', () => {
  const db = freshDb();
  addPost(db, { topic: 'news' });
  addPost(db, { topic: 'concept', trial: 'MANUAL' });
  const { posts } = dashboardSummary(db, settingsFor(db));
  assert.deepEqual(posts.map(p => [p.topic, p.trial]).toSorted(), [['How something works', 'MANUAL'], ['News', null]]);
  assert.ok(posts.every(p => !('hookChoice' in p)));
});

// ---- who made the hook choice ---------------------------------------------------------------------------------

test('RED: only the published version\'s hookChoice makes an arm: an un-chosen offer, an undone app pick and a later version are not arms', () => {
  const db = freshDb();
  addPost(db, { pkg: pkgWith(record('owner')) });
  addPost(db, { pkg: pkgWith(record('app')) });
  // hooks were offered but no pick was recorded
  addPost(db, { pkg: pkgWith(null) });
  // the app's pick (v1) was undone: the version that went out has no record
  addPost(db, { versions: [pkgWith(record('app')), pkgWith(null)], published: 1 });
  // v1 (app pick) went out; a later v2 holds another hook the owner chose: the PUBLISHED version wins
  addPost(db, { versions: [pkgWith(record('app')), pkgWith(record('owner'))], published: 0 });
  const group = groupOf(outcomesOf(db), { platform: 'instagram', topic: 'concept', band: BAND_30_45 });
  assert.equal(group.posts, 5);
  assert.deepEqual(group.rows.map(r => [r.arm, r.posts]).toSorted(), [['app', 2], ['none', 2], ['owner', 1]]);
});

test('RED: a video from before A6, a recording-first video and a link made outside the app have no hook note; the outside link is counted as left out', () => {
  const db = freshDb();
  addPost(db, { pkg: { scenes: [{ id: 'hook', narration: 'Old script.' }] } });
  addPost(db, { pkg: pkgWith(null, { generation: { method: 'manual', provider: 'recording' }, recommendedHook: 1 }) });
  db.run("INSERT INTO tracked_links (id, platform, remote_id, url, title, published_at, created_at, updated_at) VALUES ('trk1', 'instagram', 'outside1', 'https://www.instagram.com/reel/outside1/', 'Outside', ?, ?, ?)",
    new Date(T0).toISOString(), new Date(T0).toISOString(), new Date(T0).toISOString());
  const o = outcomesOf(db);
  const group = groupOf(o, { platform: 'instagram', topic: 'concept', band: BAND_30_45 });
  assert.deepEqual(group.rows.map(r => [r.arm, r.posts]), [['none', 2]]);
  assert.equal(o.groups.reduce((sum, g) => sum + (g.windowHours === 72 ? g.posts : 0), 0), 2);
  assert.equal(o.leftOut, 1);
});

test('RED: a hook whose answering line was removed keeps its row and says so', () => {
  const db = freshDb();
  addPost(db, { pkg: pkgWith(record('owner', { flag: 'payoff_deleted' })) });
  addPost(db, { pkg: pkgWith(record('app')) });
  const group = groupOf(outcomesOf(db), { platform: 'instagram', topic: 'concept', band: BAND_30_45 });
  assert.equal(group.posts, 2);
  sub(armOf(group, 'owner'), { posts: 1, flag: 'payoff_deleted' }, 'owner row');
  assert.equal(armOf(group, 'app').flag ?? null, null);
});

// ---- metrics per platform -------------------------------------------------------------------------------------

test('RED: follows is read by E3', () => {
  const db = freshDb();
  addPost(db, { readings: reads(72, { views: 100, follows: 7 }) });
  sub(cellOf(groupOf(outcomesOf(db), { platform: 'instagram' }), 'none', 'follows'), { n: 1, nRead: 1, value: 7, reason: null }, 'follows');
});

// Lead ruling (20 Dec): a cell is the MIDDLE value of the posts read in that window; two (or any even count) give the mean of
// the two middle values rounded to a whole number. The saves rate is never a median of rates: it is the sum of saves over the
// sum of reach, over the posts where both were read in the window, times 1,000.
test('RED: a cell holds the middle value of the posts read, the mean of the middle two (rounded) for an even count; a post with no reading is not a zero', () => {
  const db = freshDb();
  for (const views of [10, 40, 100]) addPost(db, { topic: 'concept', readings: reads(72, { views }) });
  addPost(db, { topic: 'concept', readings: reads(72, { saved: 3 }) });
  for (const views of [10, 41]) addPost(db, { topic: 'problem_fix', readings: reads(72, { views }) });
  const o = outcomesOf(db);
  sub(cellOf(groupOf(o, { topic: 'concept' }), 'none', 'views'), { n: 4, nRead: 3, value: 40, reason: null }, 'three read of four');
  sub(cellOf(groupOf(o, { topic: 'problem_fix' }), 'none', 'views'), { n: 2, nRead: 2, value: 26, reason: null }, 'mean of 10 and 41');
});

test('RED: the saves rate is the sum of saves over the sum of reach of the posts that have both, times 1,000; a post with no reach is left out of it', () => {
  const db = freshDb();
  addPost(db, { readings: reads(72, { views: 1, saved: 4, reach: 1000 }) });
  addPost(db, { readings: reads(72, { views: 1, saved: 8, reach: 3000 }) });
  addPost(db, { readings: reads(72, { views: 1, saved: 100 }) });
  const group = groupOf(outcomesOf(db), { platform: 'instagram' });
  sub(cellOf(group, 'none', 'savedPer1000'), { n: 3, nRead: 2, value: 3, reason: null }, 'rate');
  sub(cellOf(group, 'none', 'saved'), { n: 3, nRead: 3, value: 8 }, 'saves (middle of 4, 8, 100)');
  sub(cellOf(group, 'none', 'reach'), { n: 3, nRead: 2, value: 2000 }, 'reach (mean of 1,000 and 3,000)');
});

// R1 review, 20 Dec (lead ruling): a video of no known topic type counts on no side of a comparison (src/learning/topic-type.js),
// and Results' byTopic drops it, so E3 leaves it out of every group: no "Other topics" group.
test('RED: a video whose title fits no topic type is in no group at all', () => {
  const db = freshDb();
  addPost(db, { topic: 'other', readings: reads(72, { views: 70 }) });
  addPost(db, { topic: 'concept', readings: reads(72, { views: 80 }) });
  const o = outcomesOf(db);
  assert.deepEqual(o.groups.filter(g => g.topic === null || g.topic === undefined), [], 'a null-topic group was made');
  assert.equal(o.groups.reduce((sum, g) => sum + g.posts, 0), 1, 'only the concept video is in a group');
  sub(cellOf(groupOf(o, { topic: 'concept' }), 'none', 'views'), { value: 80 }, 'concept group');
});

test('RED: Facebook has views, shares, follows and a refused reach: no saved cell, no rate; a typed reach number replaces the refusal', () => {
  const db = freshDb();
  addPost(db, { platform: 'facebook', topic: 'concept', readings: reads(72, { views: 300, shares: 4, follows: 3 }),
    unavailable: [{ metric: 'reach', reason: 'post_impressions_unique is refused' }] });
  addPost(db, { platform: 'facebook', topic: 'problem_fix', readings: [...reads(72, { views: 300, shares: 4, follows: 3 }), ...reads(72, { reach: 900 }, { source: 'manual_form' })] });
  const o = outcomesOf(db);
  const refused = groupOf(o, { platform: 'facebook', topic: 'concept' });
  assert.deepEqual(Object.keys(armOf(refused, 'none').cells).toSorted(), ['follows', 'reach', 'shares', 'views']);
  sub(cellOf(refused, 'none', 'reach'), { nRead: 0, value: null, reason: 'unavailable' }, 'refused reach');
  sub(cellOf(refused, 'none', 'views'), { value: 300 }, 'views');
  const typed = groupOf(o, { platform: 'facebook', topic: 'problem_fix' });
  assert.deepEqual(Object.keys(armOf(typed, 'none').cells).toSorted(), ['follows', 'reach', 'shares', 'views']);
  sub(cellOf(typed, 'none', 'reach'), { nRead: 1, value: 900, reason: null }, 'typed reach');
});

test('RED: YouTube has views and shares only: no reach, saves or follows cell', () => {
  const db = freshDb();
  addPost(db, { platform: 'youtube', readings: reads(72, { views: 500, shares: 9 }) });
  const row = armOf(groupOf(outcomesOf(db), { platform: 'youtube' }), 'none');
  assert.deepEqual(Object.keys(row.cells).toSorted(), ['shares', 'views']);
  sub(row.cells.views, { value: 500 }, 'views');
});

test('RED: Facebook plays stand in for views only when the window has no views reading; a read zero wins; Instagram ignores plays', () => {
  const db = freshDb();
  addPost(db, { platform: 'facebook', topic: 'concept', readings: reads(72, { plays: 40 }) });
  addPost(db, { platform: 'facebook', topic: 'problem_fix', readings: reads(72, { views: 25, plays: 40 }) });
  addPost(db, { platform: 'facebook', topic: 'news', readings: reads(72, { views: 0, plays: 40 }) });
  addPost(db, { platform: 'instagram', topic: 'concept', readings: reads(72, { plays: 40 }) });
  const o = outcomesOf(db);
  const views = (platform, topic) => cellOf(groupOf(o, { platform, topic }), 'none', 'views');
  sub(views('facebook', 'concept'), { n: 1, nRead: 1, value: 40, reason: null }, 'plays only');
  sub(views('facebook', 'problem_fix'), { nRead: 1, value: 25 }, 'both readings');
  sub(views('facebook', 'news'), { nRead: 1, value: 0, reason: null }, 'views 0, plays 40');
  // Instagram ignores plays: that post has no reading in any window, so (R1 review, 20 Dec) it is in no group at all
  assert.deepEqual(o.groups.filter(g => g.platform === 'instagram'), [], 'Instagram plays were read');
  assert.ok(!('plays' in armOf(groupOf(o, { platform: 'facebook', topic: 'concept' }), 'none').cells), 'plays is not a cell of its own');
});

// ---- who is in a window (R1 review, 20 Dec) -------------------------------------------------------------------
// A post is in a window only when it is old enough for it (the lower edge of windowFor) AND has a reading there. Every count
// of the screen (group posts, row posts, cell n) therefore counts read posts only.

test('RED: a group whose posts have no reading in a window is not made for that window', () => {
  const db = freshDb();
  for (let i = 0; i < 3; i += 1) addPost(db, { readings: reads(72, { views: 100 + i }) });
  const o = outcomesOf(db);
  assert.deepEqual(o.groups.map(g => g.windowHours), [72], 'groups were made for windows nobody was read in');
  assert.equal(o.groups[0].posts, 3);
});

test('RED: a reel that is 3 hours old is not in the 7-day view, with or without a stray reading stamped 170 h', () => {
  const db = freshDb();
  const young = new Date(Date.now() - 3 * HOUR).toISOString();
  addPost(db, { readings: reads(168, { views: 500 }) });
  addPost(db, { publishedAt: young, readings: reads(2, { views: 9 }) });
  addPost(db, { publishedAt: young, readings: reads(170, { views: 700 }) });
  const o = outcomesOf(db);
  const week = groupOf(o, { windowHours: 168 });
  assert.equal(week.posts, 1);
  sub(cellOf(week, 'none', 'views'), { n: 1, nRead: 1, value: 500 }, 'only the old post');
  assert.deepEqual(o.groups.filter(g => g.windowHours !== 168), [], 'a 3-hour-old reel is in no window');
});

test('RED: a post read in one window and not in another counts only where it was read: group, row and cell counts agree', () => {
  const db = freshDb();
  addPost(db, { pkg: pkgWith(record('owner')), readings: [...reads(24, { views: 10 }, { label: '24h' }), ...reads(72, { views: 30 })] });
  addPost(db, { pkg: pkgWith(record('owner')), readings: reads(72, { views: 50 }) });
  addPost(db, { pkg: pkgWith(record('app')), readings: [] });
  const o = outcomesOf(db);
  const day = groupOf(o, { windowHours: 24 });
  assert.deepEqual([day.posts, day.rows.map(r => [r.arm, r.posts])], [1, [['owner', 1]]]);
  const three = groupOf(o, { windowHours: 72 });
  assert.deepEqual([three.posts, three.rows.map(r => [r.arm, r.posts])], [2, [['owner', 2]]]);
  sub(cellOf(three, 'owner', 'views'), { n: 2, nRead: 2, value: 40 }, 'both read');
});

/** Every `reason` string below the outcomes. */
const walkReasons = o => [...walk(o)].filter(({ key, value }) => key === 'reason' && value).map(({ value }) => value);

// ---- what a refusal means (R1 review, 20 Dec) -----------------------------------------------------------------
// Only Facebook reach is "refused for Reels". Facebook writes metric_unavailable for views, shares or follows when one Reel
// lacks them, and Instagram writes HTTP errors there: those are "no number" and never say anything about other windows.

test('RED: a Facebook follows refusal (views and shares read) is "no number", not the refusal for reach', () => {
  const db = freshDb();
  addPost(db, { platform: 'facebook', readings: reads(72, { views: 200, shares: 3 }), unavailable: [{ metric: 'follows', reason: 'missing for this Reel' }] });
  const row = armOf(groupOf(outcomesOf(db), { platform: 'facebook' }), 'none');
  sub(row.cells.follows, { n: 1, nRead: 0, value: null, reason: 'no_number' }, 'follows');
  sub(row.cells.reach, { nRead: 0, value: null, reason: 'no_number' }, 'reach that nobody refused');
  sub(row.cells.views, { nRead: 1, value: 200 }, 'views');
});

test('RED: an Instagram follows reading at 24 h plus a later HTTP error: 3 for the first day, "no number" for 3 and 7 days', () => {
  const db = freshDb();
  addPost(db, { readings: [...reads(24, { views: 80, follows: 3 }, { label: '24h' }), ...reads(72, { views: 90 }), ...reads(168, { views: 95 })],
    unavailable: [{ metric: 'follows', reason: 'HTTP 500' }] });
  const o = outcomesOf(db);
  sub(cellOf(groupOf(o, { windowHours: 24 }), 'none', 'follows'), { n: 1, nRead: 1, value: 3, reason: null }, 'first day');
  for (const windowHours of [72, 168]) {
    sub(cellOf(groupOf(o, { windowHours }), 'none', 'follows'), { n: 1, nRead: 0, value: null, reason: 'no_number' }, `${windowHours} h`);
  }
  assert.ok(!walkReasons(o).includes('unavailable'), 'an Instagram refusal never says "unavailable"');
});

test('guard (green before and after): a Facebook cell with a refused reach and no reach read in the window says "unavailable"; one read reach number replaces it', () => {
  const db = freshDb();
  const refusedReach = [{ metric: 'reach', reason: 'post_impressions_unique is refused' }];
  for (let i = 0; i < 3; i += 1) {
    addPost(db, { platform: 'facebook', topic: 'concept', readings: reads(72, { views: 100 + i }), unavailable: i === 0 ? refusedReach : [] });
  }
  addPost(db, { platform: 'facebook', topic: 'problem_fix', readings: reads(72, { views: 100 }), unavailable: refusedReach });
  addPost(db, { platform: 'facebook', topic: 'problem_fix', readings: reads(72, { views: 100, reach: 900 }) });
  const o = outcomesOf(db);
  sub(cellOf(groupOf(o, { platform: 'facebook', topic: 'concept' }), 'none', 'reach'), { n: 3, nRead: 0, value: null, reason: 'unavailable' }, 'one refused, two never read');
  sub(cellOf(groupOf(o, { platform: 'facebook', topic: 'problem_fix' }), 'none', 'reach'), { n: 2, nRead: 1, value: 900, reason: null }, 'a refused post and a read one');
});

// ---- the pieces the saves lines are drawn from (R1 review, 20 Dec) --------------------------------------------

test('guard (green before and after): saves 1, 2, 30 with reach 1,000 each hold a middle of 2 and a 3-post rate of 11; saves 4, 8, 100 with reach on two posts hold 8 and a 2-post rate of 3', () => {
  const db = freshDb();
  for (const saved of [1, 2, 30]) addPost(db, { topic: 'concept', readings: reads(72, { views: 1, saved, reach: 1000 }) });
  addPost(db, { topic: 'problem_fix', readings: reads(72, { views: 1, saved: 4, reach: 1000 }) });
  addPost(db, { topic: 'problem_fix', readings: reads(72, { views: 1, saved: 8, reach: 3000 }) });
  addPost(db, { topic: 'problem_fix', readings: reads(72, { views: 1, saved: 100 }) });
  const o = outcomesOf(db);
  const first = groupOf(o, { topic: 'concept' });
  sub(cellOf(first, 'none', 'saved'), { n: 3, nRead: 3, value: 2 }, 'saves 1, 2, 30');
  sub(cellOf(first, 'none', 'savedPer1000'), { n: 3, nRead: 3, value: 11 }, 'rate over 3 posts');
  const second = groupOf(o, { topic: 'problem_fix' });
  sub(cellOf(second, 'none', 'saved'), { n: 3, nRead: 3, value: 8 }, 'saves 4, 8, 100');
  sub(cellOf(second, 'none', 'savedPer1000'), { n: 3, nRead: 2, value: 3 }, 'rate over the 2 posts with reach');
});

// ---- no inference ---------------------------------------------------------------------------------------------

test('RED: with 2 or 3 posts on a side the model holds the raw numbers side by side and no difference, order, lift or winner field', () => {
  const db = freshDb();
  for (const [topic, count] of [['concept', 2], ['problem_fix', 3]]) {
    for (const choice of ['owner', 'app']) {
      for (let i = 0; i < count; i += 1) addPost(db, { topic, pkg: pkgWith(record(choice)), readings: reads(72, { views: 100 + i }) });
    }
  }
  const o = outcomesOf(db);
  for (const [topic, count] of [['concept', 2], ['problem_fix', 3]]) {
    const group = groupOf(o, { platform: 'instagram', topic });
    assert.deepEqual(group.rows.map(r => [r.arm, r.posts]).toSorted(), [['app', count], ['owner', count]]);
    sub(cellOf(group, 'owner', 'views'), { n: count, nRead: count }, `${topic} owner views`);
  }
  const banned = /^(delta|diff|difference|rank|ranking|rankings|lift|winner|leader|best|better|score|order|beats?|ahead|gap)$/i;
  for (const { path, key } of walk(o)) assert.doesNotMatch(key, banned, path);
});

test('RED: an image post is not a video outcome: it makes no group and is not counted as left out', () => {
  const db = freshDb();
  const stamp = new Date(T0).toISOString();
  db.run("INSERT INTO image_posts (id, kind, title, state, ig_posted_at, ig_url, created_at, updated_at) VALUES ('img1', 'news', 'An image post', 'published', ?, 'https://www.instagram.com/p/img1/', ?, ?)", stamp, stamp, stamp);
  const o = outcomesOf(db);
  assert.deepEqual(o.groups, []);
  assert.equal(o.leftOut, 0);
  assert.equal(o.imagePosts, 1, 'the screen says image results are not shown, so it needs to know there are some');
  assert.equal(outcomesOf(freshDb()).imagePosts, 0);
});

// ---- cost -----------------------------------------------------------------------------------------------------

/** Statements through db.all/get/run while `fn` runs: [[method, sql], ...]. */
function countStatements(db, fn) {
  const original = { all: db.all, get: db.get, run: db.run };
  const sqls = [];
  for (const name of Object.keys(original)) db[name] = (sql, ...args) => { sqls.push([name, sql]); return original[name](sql, ...args); };
  try {
    const result = fn();
    return { result, sqls, total: sqls.length };
  } finally {
    Object.assign(db, original);
  }
}
const PLATFORM_CYCLE = ['instagram', 'youtube', 'facebook'];
/** n published posts over three platforms and three topics, each with readings in all three windows. */
function bulkFixture(db, n, { plays = false } = {}) {
  db.tx(() => {
    for (let i = 0; i < n; i += 1) {
      const platform = PLATFORM_CYCLE[i % 3];
      const readings = TARGETS.flatMap(age => reads(age, platform === 'instagram' ? { views: 100 + i, reach: 1000, saved: 5, shares: 2, follows: 1 }
        : { views: 100 + i, shares: 2, ...(platform === 'facebook' ? { follows: 1, ...(plays ? { plays: 90 } : {}) } : {}) }));
      addPost(db, { platform, topic: ['concept', 'problem_fix', 'news'][i % 3], seconds: null, pkg: pkgWith(i % 2 ? record('owner') : null), readings });
    }
  });
}
// dashboardSummary asks BASE statements however many posts there are: 10 measured on the unchanged code at f789c1fc (5 and
// 500 posts alike) plus the 2 that publishedPosts now needs for all posts together (readings, unavailable rows; test/summary-batch.test.js).
// It was 2 statements per post (snapshotAt + unavailableFor each).
const PER_POST_STATEMENTS = 0;
const BASE_STATEMENTS = 12;

// The plan's "two added queries" are the readings and the refusals. The count of left-out tracked posts (outcomes.leftOut)
// needs a tracked_links read the plan did not budget: this test allows ONE statement on tracked_links, constant in the
// number of posts, besides the two (lead ruling 20 Dec). The same statement also counts the image posts (outcomes.imagePosts).
test('RED: the summary gains at most two statements for E3 (plus one tracked_links count), the same for 5 and 500 posts, and Facebook plays rows add none', () => {
  const run = (n, opts) => {
    const db = freshDb();
    bulkFixture(db, n, opts);
    const settings = settingsFor(db);
    return { n, ...countStatements(db, () => dashboardSummary(db, settings)) };
  };
  const small = run(5);
  const big = run(500);
  const withPlays = run(5, { plays: true });
  for (const r of [small, big, withPlays]) assert.ok(r.result.outcomes?.groups?.length > 0, `no outcomes for ${r.n} posts (E3 is not built)`);
  const outside = r => r.sqls.filter(([, sql]) => /tracked_links/.test(sql)).length;
  const added = r => r.total - (PER_POST_STATEMENTS * r.n + BASE_STATEMENTS) - outside(r);
  assert.ok(added(small) >= 1 && added(small) <= 2, `E3 added ${added(small)} statements for 5 posts`);
  assert.ok(outside(small) <= 1 && outside(big) <= 1, 'the left-out count must be one statement');
  assert.equal(added(big), added(small), 'the added statements grow with the number of posts');
  assert.equal(outside(big), outside(small));
  assert.equal(withPlays.total, small.total, 'plays rows changed the statement count');
  assert.deepEqual([small, big, withPlays].flatMap(r => r.sqls.filter(([method]) => method === 'run')), [], 'the summary ran a write statement');
});
