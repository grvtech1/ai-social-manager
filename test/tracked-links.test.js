// Posts made outside the app: you paste the link, the app follows the numbers. Tracking never
// touches content items, approvals or posts, and YouTube's public counts come from the API key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { parsePostUrl } from '../src/publishing/post-url.js';
import { addTrackedLink, listTrackedLinks, recordTrackedNumbers, refreshTrackedYoutube, removeTrackedLink } from '../src/analytics/tracked-links.js';

const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
const count = (db, table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;

test('post links: YouTube Shorts, youtu.be, watch and Studio links, and Instagram reels', () => {
  assert.equal(parsePostUrl('youtube', 'https://www.youtube.com/shorts/jw7HvZxOH3Y').remoteId, 'jw7HvZxOH3Y');
  assert.equal(parsePostUrl('youtube', 'https://youtu.be/jw7HvZxOH3Y').remoteId, 'jw7HvZxOH3Y');
  assert.equal(parsePostUrl('youtube', 'https://www.youtube.com/watch?v=jw7HvZxOH3Y').remoteId, 'jw7HvZxOH3Y');
  assert.equal(parsePostUrl('youtube', 'https://studio.youtube.com/video/jw7HvZxOH3Y/analytics/tab-overview/period-default').remoteId, 'jw7HvZxOH3Y');
  assert.equal(parsePostUrl('instagram', 'https://www.instagram.com/aipop_up/reel/DeUJmQozKcv/').remoteId, 'DeUJmQozKcv');
  assert.throws(() => parsePostUrl('youtube', 'http://www.youtube.com/shorts/jw7HvZxOH3Y'), /https/);
  assert.throws(() => parsePostUrl('youtube', 'https://www.instagram.com/reel/DeUJmQozKcv/'), /not a YouTube URL/);
  assert.throws(() => parsePostUrl('instagram', 'https://www.instagram.com/aipop_up/'), /post ID/);
  assert.throws(() => parsePostUrl('tiktok', 'https://www.tiktok.com/@x/video/1'), /Unknown platform/);
  assert.throws(() => parsePostUrl('youtube', 'not a link'), /full post URL/);
});

test('a tracked link is stored once, with a clean link, and never creates content, approvals or posts', () => {
  const db = freshDb();
  const before = ['content_items', 'approvals', 'posts'].map((t) => count(db, t));
  const yt = addTrackedLink(db, { platform: 'youtube', url: 'https://studio.youtube.com/video/jw7HvZxOH3Y/edit', title: '  Lambi chat  ', publishedAt: '2026-10-10' });
  assert.match(yt.id, /^trk_/);
  assert.equal(yt.url, 'https://www.youtube.com/shorts/jw7HvZxOH3Y');
  assert.equal(yt.title, 'Lambi chat');
  assert.equal(yt.publishedAt.slice(0, 10), '2026-10-10');
  const ig = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/aipop_up/reel/DeUJmQozKcv/' });
  assert.equal(ig.url, 'https://www.instagram.com/reel/DeUJmQozKcv/');
  assert.equal(ig.title, null);
  assert.throws(() => addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y' }), /already tracked/);
  assert.throws(() => addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/abcDEF12345', publishedAt: 'someday' }), /Posted on/);
  assert.throws(() => addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/abcDEF12345', publishedAt: daysAgo(-3) }), /future/);
  assert.throws(() => addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/abcDEF12345', title: 'x'.repeat(201) }), /Title/);
  assert.deepEqual(['content_items', 'approvals', 'posts'].map((t) => count(db, t)), before);
  assert.equal(listTrackedLinks(db).length, 2);
});

test('typed numbers are kept as typed: empty boxes skipped, percents capped, Instagram seconds stored as ms', () => {
  const db = freshDb();
  const yt = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', publishedAt: daysAgo(2) });
  assert.deepEqual(recordTrackedNumbers(db, yt.id, { values: { views: '123', stayedPct: '52.5', averageViewDuration: '28', likes: '' } }), { saved: 3 });
  assert.throws(() => recordTrackedNumbers(db, yt.id, { values: { stayedPct: '152' } }), /at most 100/);
  assert.throws(() => recordTrackedNumbers(db, yt.id, { values: { views: '-1' } }), /0 or more/);
  assert.throws(() => recordTrackedNumbers(db, yt.id, { values: { saved: '3' } }), /Unknown youtube number/);
  const ig = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeTP5uzxPrg/' });
  recordTrackedNumbers(db, ig.id, { values: { views: '119', reach: '106', avgWatchSeconds: '7.5', shares: '1', follows: '2', skipRate: '41' } });
  const [igRow] = listTrackedLinks(db).filter((l) => l.platform === 'instagram');
  assert.equal(igRow.latest.ig_reels_avg_watch_time.value, 7500);
  assert.equal(igRow.latest.reels_skip_rate.value, 41);
  assert.equal(igRow.latest.views.source, 'manual_form');
  const ytRow = listTrackedLinks(db).find((l) => l.id === yt.id);
  assert.equal(ytRow.latest.stayedToWatchPct.value, 52.5);
  assert.equal(ytRow.latest.likes, undefined, 'an empty box is not a 0');
  assert.throws(() => recordTrackedNumbers(db, 'trk_missing', { values: { views: '1' } }), /not found/i);
});

test('the daily YouTube refresh stores public counts, fills missing details and flags videos YouTube does not return', async () => {
  const db = freshDb();
  const a = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', title: 'My title' });
  const b = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/mN35ge1WiNQ' });
  const gone = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/xxxxxxxxxxx' });
  const ig = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeTP5uzxPrg/' });
  const asked = [];
  const lookup = async (ids) => {
    asked.push(ids);
    return [
      { videoId: 'jw7HvZxOH3Y', title: 'API title', publishedAt: daysAgo(2), views: 123, likes: null, comments: 0, durationSeconds: 55 },
      { videoId: 'mN35ge1WiNQ', title: 'Credit card', publishedAt: daysAgo(2), views: 8, likes: 1, comments: 0, durationSeconds: 59 },
    ];
  };
  assert.deepEqual(await refreshTrackedYoutube(db, lookup), { updated: 2, missing: [gone.id] });
  assert.deepEqual(asked, [['jw7HvZxOH3Y', 'mN35ge1WiNQ', 'xxxxxxxxxxx']], 'one call for all YouTube links; Instagram is not sent');
  const rows = Object.fromEntries(listTrackedLinks(db).map((l) => [l.id, l]));
  assert.equal(rows[a.id].title, 'My title', 'your own title is kept');
  assert.equal(rows[b.id].title, 'Credit card');
  assert.equal(rows[b.id].durationSeconds, 59);
  assert.ok(rows[b.id].publishedAt);
  assert.equal(rows[a.id].latest.views.value, 123);
  assert.equal(rows[a.id].latest.views.source, 'public_api');
  assert.equal(rows[a.id].latest.likes, undefined, 'hidden likes stay unknown');
  assert.match(rows[gone.id].unavailable[0].reason, /did not return/);
  assert.deepEqual(rows[ig.id].latest, {});
});

test('removing a tracked link removes only its own numbers', () => {
  const db = freshDb();
  const a = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', publishedAt: daysAgo(1) });
  const b = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/mN35ge1WiNQ', publishedAt: daysAgo(1) });
  recordTrackedNumbers(db, a.id, { values: { views: '5' } });
  recordTrackedNumbers(db, b.id, { values: { views: '6' } });
  assert.deepEqual(removeTrackedLink(db, a.id), { removed: true });
  assert.deepEqual(listTrackedLinks(db).map((l) => l.id), [b.id]);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM metric_observations WHERE post_id = ?', a.id).n, 0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM metric_observations WHERE post_id = ?', b.id).n, 1);
  assert.throws(() => removeTrackedLink(db, a.id), /not found/i);
});

test('a Studio link is kept as the public link, and a date years off is refused', () => {
  assert.equal(parsePostUrl('youtube', 'https://studio.youtube.com/video/jw7HvZxOH3Y/edit').url, 'https://www.youtube.com/shorts/jw7HvZxOH3Y');
  assert.equal(parsePostUrl('youtube', 'https://www.youtube.com/shorts/jw7HvZxOH3Y').url, 'https://www.youtube.com/shorts/jw7HvZxOH3Y');
  const db = freshDb();
  assert.throws(() => addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', publishedAt: '1970-01-01' }), /too far in the past/);
});
