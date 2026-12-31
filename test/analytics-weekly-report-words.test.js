// The weekly report the app writes itself is read by the owner: simple words, and a post with no watch reading is never called the lowest.
// All data is made up.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId } from '../src/core/util.js';
import { weeklyReport } from '../src/analytics/learning.js';

const NOW = new Date('2026-12-20T10:00:00Z');
const AT = '2026-12-16T10:00:00.000Z';

function post(db, series, metric, value, platform = 'youtube') {
  const [id, content, version] = [newId('post'), newId('cnt'), newId('ver')];
  db.run("INSERT INTO content_items (id, title, series, state, created_at, updated_at) VALUES (?, 'A made-up video', ?, 'published', ?, ?)", content, series, AT, AT);
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, 1, '{}', 'h', 'test', ?)", version, content, AT);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, published_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'apr_x', 'published', 'publish', ?, ?, ?)",
    id, content, platform, version, AT, AT, AT);
  // A share of the video watched is compared only with enough views behind it.
  for (const [name, number] of [[metric, value], ...(metric === 'views' ? [] : [['views', 200]])]) {
    db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, 72, '72h', 'test')",
      id, platform, name, number, NOW.toISOString());
  }
}

const report = (db) => weeklyReport(db, settingsFor(db), NOW).body;

test('the report compares in simple words and never ranks a post that has no watch reading', () => {
  const db = freshDb('report-words');
  for (let i = 0; i < 8; i += 1) {
    post(db, 'AI in Under a Minute', 'averageViewPercentage', 70);
    post(db, 'Prompt Fix', 'averageViewPercentage', 35);
    post(db, 'Tool Tip', 'averageViewPercentage', 0); // the platform counted nothing yet
    post(db, 'AI in Under a Minute', 'views', 40, 'facebook'); // views, no watch time
  }
  const body = report(db);
  assert.match(body, /^- On YouTube, people watched more of AI in Under a Minute than of Prompt Fix: typical video 70% against 35% \(8 and 8 videos\), after 3 days\.$/m);
  assert.match(body, /^1\. Make one more AI in Under a Minute video next week and look again: one clear difference is a hint, not a rule\.$/m);
  assert.match(body, /^How sure this is: \*\*a little\*\*\. These are hints, so try them again before you rely on them\.$/m);
  assert.doesNotMatch(body, /Tool Tip|On Facebook|0\.0%|avg|median|re-test|Evidence strength|youtube ·/);
});

test('with little or nothing to go on, the report says so in simple words', () => {
  const db = freshDb('report-words-empty');
  const empty = report(db);
  assert.match(empty, /^How sure this is: \*\*not enough yet\*\*\. Do not change your plan because of this week alone\.$/m);
  assert.match(empty, /No video posted this week has numbers from after 3 days yet/);
  assert.match(empty, /Nothing stands out yet\./);
  assert.match(empty, /No account is connected/);
  assert.match(empty, /Money spent: \$0\.000 today/);
  post(db, 'Prompt Fix', 'averageViewPercentage', 40);
  const one = report(db);
  assert.match(one, /^- 1 post has numbers so far\.$/m);
  assert.match(one, /^- Too early to tell which series holds people better\. It takes 8 videos in each of two series on one platform/m);
  db.run("INSERT INTO accounts (platform, status) VALUES ('youtube', 'disconnected')");
  assert.match(report(db), /^- YouTube: not connected$/m);
});

test('videos with no series can be the most watched, but the report does not ask for "one more" of them', () => {
  const db = freshDb('report-words-no-series');
  for (let i = 0; i < 8; i += 1) {
    post(db, null, 'averageViewPercentage', 80);
    post(db, 'Prompt Fix', 'averageViewPercentage', 35);
  }
  const body = report(db);
  assert.match(body, /people watched more of videos with no series than of Prompt Fix: typical video 80% against 35%/);
  assert.doesNotMatch(body, /Make one more/);
});
