// After a manual post: the link is checked against YouTube, the 24 h / 72 h numbers are asked
// for (or fetched from YouTube's public counts with a Data API key), and typed numbers are kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { recordManualPost } from '../src/publishing/publisher.js';
import { collectSnapshot } from '../src/analytics/collect.js';
import { numbersDue, recordNumbers, verifyYoutubePost } from '../src/analytics/manual-numbers.js';

async function approvedItem(db, settings) {
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const v = addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { versionId: v.id, acknowledged: ['disclosure.ai'], minutesSpent: 20 });
  return item;
}
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

test('a YouTube link is checked: public, private, missing, or no answer', async () => {
  const reply = (status, body = {}) => async () => ({ ok: status === 200, status, json: async () => body });
  assert.deepEqual(await verifyYoutubePost('https://www.youtube.com/shorts/abcDEF12345', { fetchImpl: reply(200, { title: 'Custom Instructions', author_name: 'AI PopUp' }) }), { status: 'public', title: 'Custom Instructions', channel: 'AI PopUp' });
  assert.equal((await verifyYoutubePost('https://youtu.be/abcDEF12345', { fetchImpl: reply(401) })).status, 'not_public');
  assert.equal((await verifyYoutubePost('https://youtu.be/abcDEF12345', { fetchImpl: reply(404) })).status, 'not_found');
  assert.equal((await verifyYoutubePost('https://youtu.be/abcDEF12345', { fetchImpl: async () => { throw new Error('offline'); } })).status, 'unknown');
});

test('a manual post gets its 24 h and 72 h check-ins, and typed numbers are kept', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = await approvedItem(db, settings);
  const post = recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/abcDEF12345' }, settings);
  const jobs = db.all("SELECT payload_json FROM jobs WHERE type = 'analytics.collect'").map((j) => JSON.parse(j.payload_json).label);
  assert.deepEqual(jobs.sort(), ['168h', '24h', '72h']);

  db.run('UPDATE posts SET published_at = ? WHERE id = ?', hoursAgo(26), post.id);
  const due = numbersDue(db, settings);
  assert.deepEqual(due.map((d) => [d.postId, d.label]), [[post.id, '24h']]);
  assert.equal(due[0].url, 'https://www.youtube.com/shorts/abcDEF12345');

  assert.throws(() => recordNumbers(db, post.id, { label: '24h', values: { views: -5 } }), /0 or more/);
  assert.throws(() => recordNumbers(db, post.id, { label: '24h', values: { madeUp: 3 } }), /Unknown/);
  const saved = recordNumbers(db, post.id, { label: '24h', values: { views: 1520, likes: 61, averageViewPercentage: 74.5, comments: '' } });
  assert.equal(saved.saved, 3, 'empty fields are skipped, not stored as 0');
  const rows = db.all('SELECT metric, value, snapshot_label, source FROM metric_observations WHERE post_id = ? ORDER BY metric', post.id);
  assert.deepEqual(rows.map((r) => [r.metric, r.value, r.snapshot_label, r.source]), [['averageViewPercentage', 74.5, '24h', 'manual_form'], ['likes', 61, '24h', 'manual_form'], ['views', 1520, '24h', 'manual_form']]);
  assert.deepEqual(numbersDue(db, settings), [], 'answered');

  db.run('UPDATE posts SET published_at = ? WHERE id = ?', hoursAgo(80), post.id);
  assert.deepEqual(numbersDue(db, settings).map((d) => d.label), ['72h']);
  db.run('UPDATE posts SET published_at = ? WHERE id = ?', hoursAgo(24 * 30), post.id);
  assert.deepEqual(numbersDue(db, settings), [], 'a month later nobody is asked any more');
});

test('Instagram watch time is typed in seconds and stored as the API unit (ms)', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = await approvedItem(db, settings);
  const post = recordManualPost(db, item.id, { platform: 'instagram', url: 'https://www.instagram.com/reel/C9xYz123AbC/' }, settings);
  recordNumbers(db, post.id, { label: '24h', values: { views: 900, avgWatchSeconds: 6.4, saved: 12 } });
  const watch = db.get("SELECT value FROM metric_observations WHERE post_id = ? AND metric = 'ig_reels_avg_watch_time'", post.id);
  assert.equal(watch.value, 6400);
});

test('with a YouTube Data API key, an unconnected channel still gets its public counts', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = await approvedItem(db, settings);
  const post = recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/abcDEF12345' }, settings);
  db.run('UPDATE posts SET published_at = ? WHERE id = ?', hoursAgo(24), post.id);
  const publicStats = async (ids) => ids.map((videoId) => ({ videoId, views: 2100, likes: 88, comments: 9 }));
  const r = await collectSnapshot({ db, secrets: null, settings, postId: post.id, label: '24h', publicStats });
  assert.equal(r.metrics, 3);
  const rows = db.all('SELECT metric, value, source FROM metric_observations WHERE post_id = ? ORDER BY metric', post.id);
  assert.deepEqual(rows.map((x) => [x.metric, x.value, x.source]), [['comments', 9, 'public_api'], ['likes', 88, 'public_api'], ['views', 2100, 'public_api']]);
  assert.deepEqual(numbersDue(db, settings).map((d) => [d.label, d.missing.includes('averageViewPercentage')]), [['24h', true]], 'watch time is still asked for: the public API does not give it');
});

test('a typed number has to be a plausible count', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = await approvedItem(db, settings);
  const post = recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/abcDEF12345' }, settings);
  assert.throws(() => recordNumbers(db, post.id, { label: '24h', values: { views: '1e300' } }), /too large/);
  assert.equal(numbersDue(db, settings, new Date(Date.now() + 26 * 3_600_000), { postIds: ['post_other'] }).length, 0, 'filtered to the posts asked about');
});
