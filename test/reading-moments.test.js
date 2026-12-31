// Two readings for one moment: the learning (collect.js snapshotAt) and the Compare page (post-comparison.js) agree on a corrected number, on the edge
// of the window, on the real age of a late reading, and a rate needs two counts of about the same time. Made-up numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { snapshotAt, snapshotsAt } from '../src/analytics/collect.js';
import { dashboardSummary, publishedPosts } from '../src/analytics/learning.js';
import { videoValues } from '../src/analytics/bayes.js';
import { recordNumbers } from '../src/analytics/manual-numbers.js';
import { postComparison } from '../src/analytics/post-comparison.js';
import { catchUpSnapshots } from '../src/analytics/snapshots.js';

const HOUR = 3_600_000;
const PUBLISHED = Date.now() - 300 * HOUR;
let made = 0;

/** A published Instagram post with readings [metric, value, age, source, label]. */
function post(db, readings, { publishedAt = PUBLISHED } = {}) {
  made += 1;
  const [id, item, version] = [`post_${made}`, `cnt_${made}`, `ver_${made}`];
  const at = new Date(publishedAt).toISOString();
  db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES (?, 'Tokens explained', 'published', ?, ?)", item, at, at);
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'h', 'test', ?)", version, item, at);
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at)
    VALUES (?, ?, 'instagram', ?, 'apr', 'published', 'publish', ?, ?, ?)`, id, item, version, at, at, at);
  for (const [metric, value, age, source = 'api', label = '72h'] of readings) {
    db.run('INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, 'instagram', metric, value, new Date(publishedAt + age * HOUR).toISOString(), age, label, source);
  }
  return id;
}
/** What each page takes for a metric at an age: [the learning, Compare]. */
function both(db, id, metric, hours) {
  const learned = snapshotAt(db, id, hours);
  assert.deepEqual(snapshotsAt(db, hours).get(id) ?? { values: {}, meta: {}, bottoms: {} }, learned, 'one post or all of them: the same');
  const compared = postComparison(db, id, post(db, [])).checkIns.find((c) => c.hours === hours).a[metric];
  return [learned.values[metric], compared?.value];
}

test('a corrected number wins over the one it corrects, on both pages', () => {
  const db = freshDb();
  const skip = (...readings) => both(db, post(db, readings.map(([value, age, source]) => ['reels_skip_rate', value, age, source])), 'reels_skip_rate', 72);
  assert.deepEqual(skip([25, 72, 'manual_form'], [75, 72, 'manual_form']), [75, 75], 'typed again for the same hour');
  assert.deepEqual(skip([25, 73, 'manual_form'], [75, 73.05, 'manual_form']), [75, 75], 'typed again three minutes later');
  assert.deepEqual(skip([25, 71.9, 'manual_form'], [75, 71.5, 'manual_form']), [75, 75], 'typed again with an earlier hour');
  assert.deepEqual(skip([85, 73, 'manual_form'], [58, 76, 'manual_form']), [58, 58], 'corrected three hours later');
  // Until Phase 5 (Results) the learning took the nearer automatic reading here and Compare the typed one; now one rule.
  assert.deepEqual(skip([85, 73, 'manual_form'], [58, 90, 'manual_form'], [40, 74, 'api']), [58, 58], 'what he typed comes before an automatic reading, on both');
  assert.deepEqual(skip([25, 72, 'manual_import'], [75, 72, 'manual_import']), [75, 75], 'the same day imported again');
  assert.deepEqual(skip([25, 72, 'api'], [75, 72, 'manual_form']), [75, 75]);
  assert.deepEqual(skip([75, 72, 'manual_form'], [25, 72, 'api']), [75, 75], 'an automatic reading corrects nothing he typed');
});

test('of the numbers he typed inside one window the latest one stands, on both pages', () => {
  const db = freshDb();
  const typed = (...readings) => both(db, post(db, readings.map(([value, age]) => ['reels_skip_rate', value, age, 'manual_form', 'manual'])), 'reels_skip_rate', 72);
  assert.deepEqual(typed([30, 73], [60, 90]), [60, 60], 'typed later, though farther from the check-in');
  assert.deepEqual(typed([30, 73], [60, 73.5]), [60, 60], 'corrected');
});

test('a typed number and an automatic one of different moments: both pages show the typed one', () => {
  const db = freshDb();
  assert.deepEqual(both(db, post(db, [['reels_skip_rate', 36, 72], ['reels_skip_rate', 83, 74, 'manual_form']]), 'reels_skip_rate', 72), [83, 83]);
});

test('a reading at the very edge of a window counts on both pages, and is not asked for again', () => {
  const db = freshDb();
  for (const [hours, edges] of [[24, [15.6, 32.4]], [72, [46.8, 97.2]], [168, [109.2, 226.8]]]) {
    for (const edge of edges) assert.deepEqual(both(db, post(db, [['views', 10, edge, 'manual_form', `${hours}h`]]), 'views', hours), [10, 10], `${edge} h for ${hours} h`);
    assert.deepEqual(both(db, post(db, [['views', 10, edges[0] - 0.02, 'manual_form', `${hours}h`]]), 'views', hours), [undefined, undefined]);
  }
  const now = new Date();
  const settings = settingsFor(db, { analytics: { snapshotAgesHours: [24] } });
  const id = post(db, [['views', 10, 15.6, 'api', '24h']], { publishedAt: now.getTime() - 25 * HOUR });
  assert.deepEqual(catchUpSnapshots(db, settings, now).filter((job) => job.postId === id && job.ageHours === 24), []);
});

test('an automatic reading that came late counts for the age it was really taken at; a number typed for another check-in does not move', () => {
  const db = freshDb();
  const late = post(db, [['views', 100, 72, 'api', '24h']]);
  assert.deepEqual(both(db, late, 'views', 72), [100, 100]);
  assert.deepEqual(both(db, late, 'views', 24), [undefined, undefined]);
  assert.equal(postComparison(db, late, post(db, [])).checkIns[1].a.views.ageHours, 72);
  assert.equal(both(db, post(db, [['views', 100, 72, 'manual_form', '24h']]), 'views', 72)[1], undefined);
});

test('a rate needs two counts read at most a quarter of the age apart', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const rate = (savedAge, reachAge) => {
    const id = post(db, [['saved', 3, savedAge, 'api', '24h'], ['shares', 3, savedAge, 'api', '24h'], ['reach', 300, reachAge, 'api', '24h']]);
    const learned = publishedPosts(db, 24).find((p) => p.id === id).calc;
    const cell = dashboardSummary(db, settings).outcomes.groups.find((g) => g.windowHours === 24).rows[0].cells.savedPer1000;
    db.run("UPDATE posts SET state = 'removed' WHERE id = ?", id);
    return [learned.saved_per_1k_reach, learned.shares_per_1k_reach, cell.value, cell.reason];
  };
  assert.deepEqual(rate(20, 26), [10, 10, 10, null], '6 h apart at 24 h');
  assert.deepEqual(rate(16, 32), [undefined, undefined, null, 'apart'], 'was: 10 for every 1,000');
});

test('typing the number again on the Numbers form corrects it for the learning too', () => {
  const db = freshDb();
  const id = post(db, [], { publishedAt: Date.now() - 73 * HOUR });
  for (const skipRate of [25, 75]) recordNumbers(db, id, { label: '72h', values: { skipRate } });
  assert.deepEqual(both(db, id, 'reels_skip_rate', 72), [75, 75]);
});

test('a rate takes its bottom number from the reading of its top number when the two picks lie too far apart', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  // Public counts at 72 h, a full reading at 94 h: the counts of 94 h belong together.
  const id = post(db, [['reach', 700, 72], ['reach', 1100, 94], ['saved', 11, 94], ['shares', 22, 94]]);
  const learned = publishedPosts(db, 72).find((p) => p.id === id);
  assert.deepEqual([learned.calc.saved_per_1k_reach, learned.calc.shares_per_1k_reach, learned.raw.reach], [10, 20, 700], 'the reach itself stays the one at 72 h');
  const cells = dashboardSummary(db, settings).outcomes.groups.find((g) => g.windowHours === 72).rows[0].cells;
  assert.deepEqual([cells.savedPer1000.value, cells.savedPer1000.nRead, cells.reach.value], [10, 1, 700]);
  // What weighs a video in a comparison uses the same two counts.
  const [weighed] = videoValues([learned], 'saved_per_1k_reach', () => null);
  assert.ok(Math.abs(weighed.value - 0.01) < 1e-9, `11 of 1,100, not of 700: ${weighed.value}`);
});

test('YouTube too; a corrected number is never the bottom of a rate', () => {
  const db = freshDb();
  const id = post(db, [['views', 700, 72], ['views', 1100, 94], ['shares', 11, 94]]);
  db.run("UPDATE posts SET platform = 'youtube' WHERE id = ?", id);
  assert.equal(publishedPosts(db, 72).find((p) => p.id === id).calc.shares_per_1k_views, 10);
  const typed = post(db, [['reach', 500, 94, 'manual_form'], ['reach', 1000, 70, 'manual_form'], ['saved', 5, 94]]);
  assert.equal(publishedPosts(db, 72).find((p) => p.id === typed).calc.saved_per_1k_reach, undefined, '500 was corrected to 1,000, and that one is 24 h away');
});
