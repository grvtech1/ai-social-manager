// "Numbers bharne ka time": posts made outside the app (Published links) get check-ins too, and a
// reminder for each check-in is sent once (Telegram, through the alerts it already sends).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addTrackedLink, recordTrackedNumbers } from '../src/analytics/tracked-links.js';
import { trackedNumbersDue } from '../src/analytics/manual-numbers.js';
import { numbersReminderJob } from '../src/analytics/numbers-reminder.js';
import { alertText } from '../src/notify/messages.js';

const hoursAgo = (h, from = Date.now()) => new Date(from - h * 3_600_000).toISOString();

function observe(db, linkId, platform, metric, value, ageHours) {
  db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, post_age_hours, snapshot_label, source) VALUES (?, ?, ?, ?, ?, ?, 'daily', 'public_api')", linkId, platform, metric, value, new Date().toISOString(), ageHours);
}

test('a tracked post 30 h old: the 24 h check-in asks only for what is not known yet', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const yt = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', title: 'Lambi chat', publishedAt: hoursAgo(30) });
  addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeUJmQozKcv/' }); // no date: no check-in
  observe(db, yt.id, 'youtube', 'views', 126, 25); // the daily public count already covers views
  const due = trackedNumbersDue(db, settings);
  assert.equal(due.length, 1);
  assert.equal(due[0].trackedId, yt.id);
  assert.equal(due[0].label, '24h');
  assert.deepEqual(due[0].missing, ['averageViewPercentage']);
  assert.deepEqual(due[0].missingLabels, ['Average % viewed']);
  assert.equal(due[0].title, 'Lambi chat');
});

test('numbers that arrive by themselves are not asked for; only the latest open check-in of a post is', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/QonKOJzjauU', publishedAt: hoursAgo(250) }); // 168 h open; 72 h closed at 216 h
  const due = trackedNumbersDue(db, settings, new Date(), { auto: { youtube: ['views'] } });
  assert.deepEqual(due.map((d) => [d.label, d.missing]), [['168h', ['averageViewPercentage']]]);
  const ig = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeAGRYJNkNM/', publishedAt: hoursAgo(30) });
  assert.ok(!trackedNumbersDue(db, settings, new Date(), { auto: { youtube: ['views'], instagram: ['views', 'ig_reels_avg_watch_time'] } }).some((d) => d.trackedId === ig.id), 'Instagram connected: nothing to type');
});

test('typing the numbers closes the open check-in, even typed late (50 h for the 24 h one); past 3x its age it is not asked', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const yt = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', publishedAt: hoursAgo(50) });
  assert.equal(trackedNumbersDue(db, settings)[0].label, '24h');
  recordTrackedNumbers(db, yt.id, { values: { views: '126', averageViewPercentage: '61' }, ages: settings.analytics.snapshotAgesHours });
  assert.deepEqual(trackedNumbersDue(db, settings), []);
  const old = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeTP5uzxPrg/', publishedAt: hoursAgo(24 * 30) });
  assert.ok(!trackedNumbersDue(db, settings).some((d) => d.trackedId === old.id && d.label === '24h'));
});

test('the evening reminder: one message per new check-in, never the same one twice', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeUJmQozKcv/', title: 'AI <bhool> gaya', publishedAt: hoursAgo(26) });
  const first = numbersReminderJob({ db, settings });
  assert.equal(first.queued, 1);
  const again = numbersReminderJob({ db, settings });
  assert.equal(again.queued, 0, 'already reminded');
  const rows = db.all("SELECT data_json FROM reports WHERE kind = 'numbers_due'");
  assert.equal(rows.length, 1);
  const items = JSON.parse(rows[0].data_json).items;
  const text = alertText([{ kind: 'numbers_due', items }]);
  assert.match(text, /Numbers bharne ka time/);
  assert.match(text, /AI &lt;bhool&gt; gaya/, 'titles are escaped for Telegram HTML');
  assert.match(text, /Instagram, 24h/);
  assert.match(text, /Results → Published links/);
});

test('nothing due → no report and no message', () => {
  const db = freshDb();
  assert.deepEqual(numbersReminderJob({ db, settings: settingsFor(db) }), { queued: 0 });
  assert.equal(db.get("SELECT COUNT(*) AS n FROM reports WHERE kind = 'numbers_due'").n, 0);
});

test('a long reminder shows 8 lines and says how many more', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ title: `Video ${i + 1}`, platform: 'YouTube', label: '24h', missing: ['Average % viewed'], where: 'Results → Published links → Numbers…' }));
  const text = alertText([{ kind: 'numbers_due', items }]);
  assert.equal((text.match(/^• /gm) ?? []).length, 8);
  assert.match(text, /…aur 2/);
});
