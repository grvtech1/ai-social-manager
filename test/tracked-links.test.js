// Posts made outside the app: you paste the link, the app follows the numbers. Tracking never
// touches content items, approvals or posts, and YouTube's public counts come from the API key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { parsePostUrl } from '../src/publishing/post-url.js';
import { addTrackedLink, listTrackedLinks, recordTrackedNumbers, refreshTrackedFacebook, refreshTrackedInstagram, refreshTrackedLinksJob, refreshTrackedYoutube, refreshTrackedYoutubeAnalytics, removeTrackedLink, trackedRefreshSources, trackedRefreshFailure, TRACKED_OFFLINE_RETRY_SEC } from '../src/analytics/tracked-links.js';
import { linkMyVideo, listMyVideos } from '../src/analytics/my-videos.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';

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

test('Instagram (account connected): each tracked Reel is found in your recent media and its insights are stored', async () => {
  const db = freshDb();
  const a = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeUJmQozKcv/', publishedAt: daysAgo(2) });
  const b = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/aipop_up/reel/DeTP5uzxPrg/' });
  const other = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/Dd_mozRh8jP/' });
  addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y' });
  let mediaCalls = 0;
  const lookup = {
    media: async () => {
      mediaCalls += 1;
      return [{ id: '1801', shortcode: 'DeUJmQozKcv' }, { id: '1802', permalink: 'https://www.instagram.com/reel/DeTP5uzxPrg/' }];
    },
    insights: async (mediaId) => (mediaId === '1801'
      ? { values: { views: 137, reach: 120, reels_skip_rate: 41, ig_reels_avg_watch_time: 6200, saved: 3 }, unavailable: { follows: 'Not returned by the API for this media' } }
      : { values: { views: 119 }, unavailable: {} }),
  };
  const r = await refreshTrackedInstagram(db, lookup);
  assert.deepEqual(r, { updated: 2, missing: [other.id] });
  assert.equal(mediaCalls, 1, 'one media list for all Reels');
  const rows = Object.fromEntries(listTrackedLinks(db).map((l) => [l.id, l]));
  assert.equal(rows[a.id].latest.views.value, 137);
  assert.equal(rows[a.id].latest.views.source, 'api');
  assert.equal(rows[a.id].latest.reels_skip_rate.value, 41);
  assert.equal(rows[a.id].latest.ig_reels_avg_watch_time.value, 6200, 'milliseconds, like the typed numbers');
  assert.ok(rows[a.id].unavailable.some((u) => u.metric === 'follows'));
  assert.equal(rows[b.id].latest.views.value, 119);
  assert.match(rows[other.id].unavailable[0].reason, /not in the connected Instagram account/i);
});

test('YouTube Analytics (channel connected): averages and shares for tracked videos; a video of another channel is flagged', async () => {
  const db = freshDb();
  const mine = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', publishedAt: '2026-10-10' });
  const notMine = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/mN35ge1WiNQ' });
  const asked = [];
  const metricsFor = async (videoId, startDate) => {
    asked.push([videoId, startDate]);
    if (videoId === 'mN35ge1WiNQ') throw Object.assign(new Error('Forbidden'), { status: 403 });
    return { views: 134, averageViewPercentage: 61.5, averageViewDuration: 33, shares: 2, subscribersGained: 1 };
  };
  const r = await refreshTrackedYoutubeAnalytics(db, metricsFor);
  assert.deepEqual(r, { updated: 1, missing: [notMine.id] });
  assert.deepEqual(asked[0], ['jw7HvZxOH3Y', '2026-10-10']);
  const rows = Object.fromEntries(listTrackedLinks(db).map((l) => [l.id, l]));
  assert.equal(rows[mine.id].latest.averageViewPercentage.value, 61.5);
  assert.equal(rows[mine.id].latest.averageViewPercentage.source, 'api');
  assert.match(rows[notMine.id].unavailable.find((u) => u.metric === 'analytics').reason, /connected channel/i);
});

test('the refresh job says what it could not do instead of nothing: no key, nothing connected', async () => {
  const db = freshDb();
  addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeUJmQozKcv/' });
  const settings = settingsFor(db);
  const secrets = { has: () => false, get: async () => null };
  const r = await refreshTrackedLinksJob({ db, secrets, settings });
  assert.match(r.instagram.skipped, /Instagram is not connected/);
  assert.deepEqual(trackedRefreshSources(db, secrets), { youtubeKey: false, youtubeConnected: false, instagramConnected: false, facebookConnected: false });
});

test('my videos: every file in the folder is on Home; a video on YouTube and Instagram is one card with both posts', async () => {
  const db = freshDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-myvideos-'));
  const put = (name, mtime) => {
    fs.writeFileSync(path.join(dir, name), 'x');
    if (mtime) fs.utimesSync(path.join(dir, name), new Date(mtime), new Date(mtime));
  };
  put('lambi-chat.mp4');
  put('lambi-chat.png'); // same name = its cover
  put('credit_card.mp4');
  put('sirf-recorded.mov', '2026-10-12T05:00:00Z'); // not posted: still on Home, newest by file date
  put('notes.txt');
  const frames = [];
  const makeFrame = async (video, out) => {
    frames.push(path.basename(video));
    fs.writeFileSync(out, 'jpg');
  };
  const yt = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y', title: 'Lambi chat (YT)', publishedAt: '2026-10-10' });
  const ig = addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeUJmQozKcv/', title: 'Lambi chat (IG)', publishedAt: '2026-10-09' });
  const card = addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/mN35ge1WiNQ', title: 'Credit card', publishedAt: '2026-10-11' });
  linkMyVideo(db, ig.id, 'lambi-chat.mp4', { dir });
  linkMyVideo(db, yt.id, 'lambi-chat.mp4', { dir });
  linkMyVideo(db, card.id, 'credit_card.mp4', { dir });
  recordTrackedNumbers(db, yt.id, { values: { views: '126', stayedPct: '52.5' } });
  recordTrackedNumbers(db, ig.id, { values: { views: '137' } });

  const toUrl = (f) => `/files/${path.relative(dir, f).split(path.sep).join('/')}`;
  const videos = await listMyVideos(db, { dir, toUrl, makeFrame });
  assert.deepEqual(videos.map((v) => v.name), ['sirf-recorded.mov', 'credit_card.mp4', 'lambi-chat.mp4'], 'newest first; a .txt is not a video');
  const [recorded, credit, lambi] = videos;
  assert.equal(recorded.title, 'sirf recorded', 'no post yet → the file name is the title');
  assert.deepEqual(recorded.posts, []);
  assert.equal(lambi.title, 'Lambi chat (YT)', 'the YouTube title names the video');
  assert.equal(lambi.publishedAt, '2026-10-09T00:00:00.000Z', 'the first post date');
  assert.equal(lambi.videoUrl, '/files/lambi-chat.mp4');
  assert.equal(lambi.coverUrl, '/files/lambi-chat.png', 'an image with the same name is the cover');
  assert.deepEqual(lambi.posts.map((p) => [p.platform, p.views]), [['youtube', 126], ['instagram', 137]]);
  assert.equal(lambi.posts[0].stayed, '52.5% stayed');
  assert.equal(credit.coverUrl, '/files/.frames/credit_card.mp4.jpg', 'no image → a frame from the video');
  assert.deepEqual(frames.sort(), ['credit_card.mp4', 'sirf-recorded.mov']);
  await listMyVideos(db, { dir, toUrl, makeFrame });
  assert.equal(frames.length, 2, 'a frame is made once, not on every page load');

  assert.throws(() => linkMyVideo(db, yt.id, '../app.db', { dir }), /pick a file/);
  assert.throws(() => linkMyVideo(db, yt.id, 'missing.mp4', { dir }), /not in the my-videos folder/);
  assert.throws(() => linkMyVideo(db, yt.id, 'notes.txt', { dir }), /pick a file/);
  assert.throws(() => linkMyVideo(db, 'trk_missing', 'credit_card.mp4', { dir }), /not found/i);
  fs.renameSync(path.join(dir, 'credit_card.mp4'), path.join(dir, 'Credit_Card.mp4'));
  assert.equal((await listMyVideos(db, { dir, toUrl, makeFrame })).find((v) => v.name === 'Credit_Card.mp4').posts.length, 1, 'a rename that only changes case keeps the posts');
  fs.renameSync(path.join(dir, 'Credit_Card.mp4'), path.join(dir, 'credit_card.mp4'));
  assert.equal(linkMyVideo(db, card.id, '', { dir }).videoFile, null, 'an empty choice unlinks the post');
  assert.equal((await listMyVideos(db, { dir, toUrl, makeFrame })).find((v) => v.name === 'credit_card.mp4').posts.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('my videos: a missing folder is an empty list, and a video ffmpeg cannot read still shows (no cover)', async () => {
  const db = freshDb();
  assert.deepEqual(await listMyVideos(db, { dir: path.join(os.tmpdir(), 'asm-no-such-folder-xyz') }), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-myvideos-'));
  fs.writeFileSync(path.join(dir, 'broken.mp4'), 'not a video');
  let tries = 0;
  const makeFrame = async () => {
    tries += 1;
    throw new Error('ffmpeg failed');
  };
  const [v] = await listMyVideos(db, { dir, makeFrame });
  assert.equal(v.coverUrl, null);
  await listMyVideos(db, { dir, makeFrame });
  assert.equal(tries, 1, 'a failed frame is not retried on every page load');
  assert.deepEqual(fs.readdirSync(path.join(dir, '.frames')), [], 'no half-written frame is left');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('my videos: a slow cover never holds up Home; it shows on the next load', async () => {
  const db = freshDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-myvideos-'));
  fs.writeFileSync(path.join(dir, 'slow.mp4'), 'x');
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const makeFrame = async (video, out) => {
    await gate;
    fs.writeFileSync(out, 'jpg');
  };
  const toUrl = (f) => `/files/${path.relative(dir, f).split(path.sep).join('/')}`;
  const started = Date.now();
  const [first] = await listMyVideos(db, { dir, toUrl, makeFrame, frameWaitMs: 50 });
  assert.equal(first.coverUrl, null, 'no cover yet');
  assert.ok(Date.now() - started < 2_000, 'the list came back without waiting for the frame');
  release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const [second] = await listMyVideos(db, { dir, toUrl, makeFrame, frameWaitMs: 50 });
  assert.equal(second.coverUrl, '/files/.frames/slow.mp4.jpg');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('my videos with real FFmpeg: a "%d" in the name still gets its frame; a text file named .mp4 is refused', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const db = freshDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-myvideos-'));
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=d=2:s=180x320:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, 'clip%d.mp4')], { timeoutMs: 60_000 });
  fs.writeFileSync(path.join(dir, 'fake.mp4'), "ffconcat version 1.0\nfile 'C:/Windows/win.ini'\n");
  const videos = await listMyVideos(db, { dir, toUrl: (f) => path.basename(f) });
  const byName = Object.fromEntries(videos.map((v) => [v.name, v]));
  assert.equal(byName['clip%d.mp4'].coverUrl, 'clip%d.mp4.jpg', 'the literal name, not a numbered pattern');
  assert.equal(byName['fake.mp4'].coverUrl, null, 'only real video formats are opened');
  assert.deepEqual(fs.readdirSync(path.join(dir, '.frames')), ['clip%d.mp4.jpg'], 'nothing else is written');
  fs.rmSync(dir, { recursive: true, force: true });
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

test('one source failing (expired YouTube login) does not stop the others; all failing fails the job', async (t) => {
  const db = freshDb();
  addTrackedLink(db, { platform: 'youtube', url: 'https://youtu.be/jw7HvZxOH3Y' });
  addTrackedLink(db, { platform: 'instagram', url: 'https://www.instagram.com/reel/DeUJmQozKcv/' });
  for (const platform of ['youtube', 'instagram']) saveAccount(db, platform, { status: 'connected' });
  const settings = settingsFor(db);
  const secrets = { has: () => false, get: async () => null }; // no tokens stored: both logins fail
  await assert.rejects(refreshTrackedLinksJob({ db, secrets, settings }), /Refreshing tracked links failed: youtubeAnalytics: .*instagram: /s);
});

test('a Facebook Reel can be tracked: numbers from the Page insights; one of another Page is typed instead', async () => {
  const db = freshDb();
  const mine = addTrackedLink(db, { platform: 'facebook', url: 'https://www.facebook.com/reel/1234567890', title: 'FB reel' });
  assert.equal(mine.url, 'https://www.facebook.com/reel/1234567890/');
  assert.ok(mine.fields.some((f) => f.key === 'avgWatchSeconds' && f.metric === 'fb_reels_avg_watch_time'));
  const other = addTrackedLink(db, { platform: 'facebook', url: 'https://www.facebook.com/someone/videos/9876543210/' });
  const r = await refreshTrackedFacebook(db, async (id) => {
    if (id === '9876543210') throw new Error('Unsupported get request');
    return { values: { views: 40, reach: 90, fb_reels_avg_watch_time: 6200 }, unavailable: { shares: 'Not returned by the API for this Reel' } };
  });
  assert.deepEqual(r, { updated: 1, missing: [other.id] });
  const links = listTrackedLinks(db);
  const after = links.find((l) => l.id === mine.id);
  assert.equal(after.latest.views.value, 40);
  assert.equal(after.latest.fb_reels_avg_watch_time.value, 6200);
  assert.ok(after.unavailable.some((u) => u.metric === 'shares'));
  assert.ok(links.find((l) => l.id === other.id).unavailable.some((u) => u.metric === '*' && /type its numbers/.test(u.reason)));
  await assert.rejects(refreshTrackedFacebook(db, async () => { throw Object.assign(new Error('Facebook refused the Page token'), { code: 'missing_requirement' }); }), /refused/, 'a broken connection is said once');
  db.close();
});

// 28 Nov-4 Dec the 07:00 refresh failed every other day with "fetch failed / ENOTFOUND" (the laptop had just woken and
// the internet was not up yet) and never used its second attempt: a plain Error is final. When every source failed only
// because the network was down, the job now asks for a try again in 15 minutes; any other failure stays final.
test('all sources failing only for lack of internet asks for a later try; any other failure stays final', () => {
  const dns = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  const ours = Object.assign(new Error('Network error calling oauth2.googleapis.com: ENOTFOUND'), { retryable: true, details: { notSent: true } });
  const login = new Error('YouTube login expired: connect it again');
  const offline = trackedRefreshFailure([['youtube', dns], ['youtubeAnalytics', ours]]);
  assert.match(offline.message, /^Refreshing tracked links failed: youtube: fetch failed; youtubeAnalytics: Network error/);
  assert.equal(offline.retryable, true);
  assert.equal(offline.details.retryAfterSec, TRACKED_OFFLINE_RETRY_SEC);
  assert.ok(TRACKED_OFFLINE_RETRY_SEC >= 10 * 60);
  // a timeout reached the platform (slow, not offline): stays final so the failure alert says so (code review 5 Dec)
  const timeout = Object.assign(new Error('Network error calling graph.instagram.com: timeout'), { retryable: true, details: { uncertain: false } });
  assert.notEqual(trackedRefreshFailure([['youtube', dns], ['instagram', timeout]]).retryable, true);
  const mixed = trackedRefreshFailure([['youtube', dns], ['instagram', login]]);
  assert.notEqual(mixed.retryable, true, 'an expired login is not fixed by waiting');
  assert.match(mixed.message, /instagram: YouTube login expired/);
});
