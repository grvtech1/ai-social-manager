// "A table you made yourself" (row 13.9): the look writes nothing and says what the add would write, with the same checks; a line
// that cannot be used says why in plain words. Made-up posts in a scratch database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { importMetricsCsv } from '../src/analytics/collect.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { newId } from '../src/core/util.js';
import { seedMetricDefinitions } from '../src/analytics/metrics.js';

const LINK = 'https://www.instagram.com/reel/MadeUp1/';
const PUBLISHED = '2026-12-01T13:00:00.000Z';
const HEAD = 'platform,post,metric,value,as_of';

async function posted(db) {
  seedMetricDefinitions(db);
  const item = createContentItem(db, { title: 'Made up: five free tools', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settingsFor(db)), { createdBy: 'test' });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', 'Made up: five free tools', item.id);
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const approval = db.get('SELECT id FROM approvals WHERE content_id = ?', item.id);
  db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
    VALUES (?, ?, 'instagram', ?, ?, 'published', 'publish', 'MadeUp1', ?, ?, ?, ?)`, newId('post'), item.id, version.id, approval.id, LINK, PUBLISHED, PUBLISHED, PUBLISHED);
}
const rows = (db) => db.all('SELECT metric, value, collected_at FROM metric_observations ORDER BY metric, value');

test('the look says what would be added and writes nothing; the add writes exactly that, and the same table again has nothing new', async () => {
  const db = freshDb('own-table');
  try {
    await posted(db);
    const csv = `${HEAD}\ninstagram,${LINK},views,120,2026-12-05\ninstagram,${LINK}?igsh=abc,likes,9,2026-12-05\ninstagram,${LINK},likes,9,2026-12-05`;
    const look = importMetricsCsv(db, csv, { dryRun: true });
    assert.equal(look.imported, 2);
    assert.equal(look.alreadyThere, 1, 'the same line twice counts once');
    assert.deepEqual(look.found, [{ title: 'Made up: five free tools', platform: 'instagram', add: 2, already: 1 }]);
    assert.deepEqual(rows(db), []);
    const added = importMetricsCsv(db, csv);
    assert.equal(added.imported, 2);
    assert.equal(rows(db).length, 2);
    const again = importMetricsCsv(db, csv, { dryRun: true });
    assert.equal(again.imported, 0);
    assert.equal(again.alreadyThere, 3);
  } finally {
    db.close();
  }
});

test('a day alone means the end of that day, so numbers read on the day of posting are taken', async () => {
  const db = freshDb('own-table-day');
  try {
    await posted(db);
    const r = importMetricsCsv(db, `${HEAD}\ninstagram,${LINK},views,40,2026-12-01`);
    assert.deepEqual(r.errors, []);
    assert.equal(rows(db)[0].collected_at, new Date('2026-12-01T23:59:00').toISOString());
  } finally {
    db.close();
  }
});

test('a header in quotes is read, as a spreadsheet saves it; a day after today is refused', async () => {
  const db = freshDb('own-table-quotes');
  try {
    await posted(db);
    const look = importMetricsCsv(db, `"platform","post","metric","value","as_of"\ninstagram,${LINK},views,9,2026-12-05`, { dryRun: true });
    assert.equal(look.imported, 1);
    assert.deepEqual(look.errors, []);
    for (const day of ['2062-12-20', '2062-12-20 10:00']) {
      const bad = importMetricsCsv(db, `${HEAD}\ninstagram,${LINK},views,9,${day}`, { dryRun: true });
      assert.equal(bad.imported, 0, day);
      assert.match(JSON.stringify(bad.errors), /after today/, day);
    }
  } finally { db.close(); }
});

test('each line that cannot be used says why in plain words, by its line number in the file', async () => {
  const db = freshDb('own-table-bad');
  try {
    await posted(db);
    const lines = [
      HEAD,
      `tiktok,${LINK},views,1,2026-12-05`,
      'instagram,,views,1,2026-12-05',
      `instagram,${LINK},made_up,1,2026-12-05`,
      `instagram,${LINK},views,many,2026-12-05`,
      `instagram,${LINK},views,,2026-12-05`,
      `instagram,${LINK},views,1,05/12/2026`,
      `instagram,${LINK},views,1,2026-13-45`,
      `instagram,${LINK},views,1,200,2026-12-05`,
      'instagram,https://example.com/other,views,1,2026-12-05',
      `instagram,${LINK},views,1,2026-11-01`,
    ];
    const r = importMetricsCsv(db, lines.join('\n'), { dryRun: true });
    assert.equal(r.imported, 0);
    assert.deepEqual(r.errors.map((e) => [e.line, e.error]), [
      [2, 'The platform must be youtube, instagram or facebook.'],
      [3, 'The post column needs the link to the post.'],
      [4, 'Instagram has no number called "made_up".'],
      [5, 'The value must be a number, 0 or more.'],
      [6, 'The value must be a number, 0 or more.'],
      [7, 'Write the day as year-month-day, like 2026-12-20.'],
      [8, 'Write the day as year-month-day, like 2026-12-20.'],
      [9, 'This line has more cells than the first line. Write numbers without commas.'],
      [10, 'No video posted from the app on Instagram has this link.'],
      [11, 'The day is before the post went up.'],
    ]);
    assert.throws(() => importMetricsCsv(db, HEAD), /at least one data row/);
    assert.throws(() => importMetricsCsv(db, 'a,b\n1,2'), /Header must contain/);
  } finally {
    db.close();
  }
});

test('a number split by a comma is refused, never cut to its first part', async () => {
  const db = freshDb('own-table-comma');
  try {
    await posted(db);
    const head = 'platform,post,metric,as_of,value,note';
    const row = (rest) => `instagram,${LINK},views,2026-12-05,${rest}`;
    const look = importMetricsCsv(db, [head, row('1,200,'), row('1,200'), row('1,00,000'), row('"1,200",ok'), row('"1,200'), row('7,"good, very good"'), row('8,seen, twice'), row('9,'), row('10,2 reels')].join('\n'));
    assert.deepEqual(look.errors.map((e) => e.line), [2, 3, 4, 5, 6, 8]);
    assert.match(look.errors[0].error, /comma/);
    assert.match(look.errors[4].error, /quote/);
    assert.deepEqual(db.all('SELECT value FROM metric_observations ORDER BY value').map((r) => r.value), [7, 9, 10]);
    const spare = importMetricsCsv(db, `${HEAD}\ninstagram,${LINK},views,11,2026-12-05,`, { dryRun: true });
    assert.deepEqual([spare.imported, spare.rejected], [1, 0], 'a spare comma at the end changes nothing');
  } finally { db.close(); }
});

test('the same table read before 05:30 and again later that day is stored once', async (t) => {
  process.env.TZ = 'Asia/Kolkata';
  const db = freshDb('own-table-day');
  try {
    await posted(db);
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T23:00:00Z') }); // 04:30 on the 28th
    const table = `${HEAD}\ninstagram,${LINK},views,9,2026-12-28`;
    assert.equal(importMetricsCsv(db, table).imported, 1);
    t.mock.timers.setTime(Date.parse('2026-12-28T06:30:00Z'));
    const again = importMetricsCsv(db, table);
    assert.deepEqual([again.imported, again.alreadyThere], [0, 1]);
  } finally { db.close(); }
});

test('a time later today is refused; an earlier one is taken', async (t) => {
  process.env.TZ = 'Asia/Kolkata';
  const db = freshDb('own-table-time');
  try {
    await posted(db);
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-28T06:30:00Z') }); // noon on the 28th
    const rows = ['2026-12-28 19:41', '2026-12-28T06:31:00Z', '2026-12-28 11:00'].map((when, i) => `instagram,${LINK},views,${i + 1},${when}`);
    const look = importMetricsCsv(db, [HEAD, ...rows].join('\n'), { dryRun: true });
    assert.deepEqual([look.imported, look.errors.map((e) => e.line)], [1, [2, 3]]);
    assert.match(look.errors[0].error, /later than now/);
  } finally { db.close(); }
});
