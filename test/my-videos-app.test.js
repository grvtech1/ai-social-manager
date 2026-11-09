// "Meri videos" on Home also shows every video the app itself published (17 Oct: the bookshelf Reel went out on
// YouTube, Facebook and Instagram from the app and was missing there, because the list read only the my-videos
// folder). One card per video: its chosen cover, the video itself, each post's link and latest numbers; never twice
// when the same post is also linked to a file in the folder. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId } from '../src/core/util.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { listMyVideos } from '../src/analytics/my-videos.js';
import { svgToPng } from '../src/media/slides.js';

const noFrame = async () => { throw new Error('no ffmpeg in this test'); };
const toUrl = (f) => (f ? `/files/${path.relative(paths.data, f).split(path.sep).join('/')}` : null);

/** An approved video with a chosen cover, and its posts as the publish step leaves them. */
async function appVideo(db, settings, { title, posts }) {
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  db.run('UPDATE content_items SET title = ? WHERE id = ?', title, item.id); // (the sample script names it after its idea)
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  const dir = db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir;
  const cover = path.join(dir, 'covers', '20261017T082304Z', 'cover-1A-pro.png');
  fs.mkdirSync(path.dirname(cover), { recursive: true });
  fs.writeFileSync(cover, svgToPng('<svg xmlns="http://www.w3.org/2000/svg" width="54" height="96"><rect width="54" height="96" fill="#d33"/></svg>'));
  db.run('UPDATE renders SET cover_path = ? WHERE id = ?', cover, renderId);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  const ids = {};
  for (const p of posts) {
    const id = newId('post');
    db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, remote_id, remote_url, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, item.id, p.platform, approval.version_id, approval.id, p.state ?? 'published', p.mode ?? 'publish', `r${id}`, p.url ?? null, p.at ?? null, p.at ?? '2026-10-17T08:41:00Z', p.at ?? '2026-10-17T08:41:00Z');
    for (const [metric, value, at] of p.numbers ?? []) {
      db.run("INSERT INTO metric_observations (post_id, platform, metric, value, collected_at, source) VALUES (?, ?, ?, ?, ?, 'api')", id, p.platform, metric, value, at);
    }
    ids[p.platform] = id;
  }
  return { item, cover, ids, video: db.get('SELECT video_path FROM renders WHERE id = ?', renderId).video_path };
}

test('a video the app published is in Meri videos: its cover, the video, each post\'s link and latest numbers', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(paths.uploads, 'my-videos-'));
  const { item, cover, video } = await appVideo(db, settings, {
    title: 'AI ne police ko jhoothi murder tip bheji',
    posts: [
      { platform: 'instagram', url: 'https://www.instagram.com/reel/Del9-V7iEyF/', at: '2026-10-17T11:10:28Z', numbers: [['views', 40, '2026-10-17T12:00:00Z'], ['views', 162, '2026-10-18T11:10:00Z']] },
      { platform: 'facebook', url: 'https://www.facebook.com/reel/1122369976920429/', at: '2026-10-17T08:42:00Z' },
      { platform: 'youtube', url: 'https://www.youtube.com/shorts/xXL14Fs9A7U', at: '2026-10-17T08:41:28Z', numbers: [['views', 22, '2026-10-18T09:00:00Z'], ['likes', 3, '2026-10-18T09:00:00Z']] },
    ],
  });
  const videos = await listMyVideos(db, { dir, toUrl, makeFrame: noFrame, frameWaitMs: 10 });
  assert.equal(videos.length, 1);
  const [v] = videos;
  assert.equal(v.title, 'AI ne police ko jhoothi murder tip bheji');
  assert.equal(v.source, 'app');
  assert.equal(v.name, `app-${item.id}`);
  assert.equal(v.publishedAt, '2026-10-17T08:41:28Z', 'the first post');
  assert.equal(v.coverUrl, toUrl(cover), 'his chosen cover');
  assert.equal(v.videoUrl, toUrl(video));
  assert.deepEqual(v.posts.map((p) => [p.platform, p.url, p.views]), [
    ['youtube', 'https://www.youtube.com/shorts/xXL14Fs9A7U', 22],
    ['instagram', 'https://www.instagram.com/reel/Del9-V7iEyF/', 162],
    ['facebook', 'https://www.facebook.com/reel/1122369976920429/', null],
  ]);
  assert.equal(v.posts[0].likes, 3);
  // 20 Oct: the Facebook post has no number days after posting: Home offers to ask for it again.
  assert.deepEqual(v.posts.map((p) => p.missing), [false, false, true]);
  // Only views so far: too early to say why (Results → Views kyun?).
  assert.equal(v.why.key, 'early');
  db.close();
});

test('only published posts count; a video never shows twice when its post is also linked to a file in the folder', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const dir = fs.mkdtempSync(path.join(paths.uploads, 'my-videos-'));
  await appVideo(db, settings, { title: 'Abhi publish nahi hua', posts: [{ platform: 'youtube', state: 'failed', url: null }] });
  await appVideo(db, settings, { title: 'Folder mein bhi hai', posts: [{ platform: 'youtube', url: 'https://www.youtube.com/shorts/abcDEF12345', at: '2026-10-11T10:00:00Z' }] });
  fs.writeFileSync(path.join(dir, 'research-paper.mp4'), Buffer.from('not really a video'));
  db.run(`INSERT INTO tracked_links (id, platform, remote_id, url, title, published_at, video_file, created_at, updated_at)
    VALUES ('tl_1', 'youtube', 'abcDEF12345', 'https://www.youtube.com/shorts/abcDEF12345', 'AI research paper: 3 checks', '2026-10-11T10:00:00Z', 'research-paper.mp4', '2026-10-11T10:00:00Z', '2026-10-11T10:00:00Z')`);
  const videos = await listMyVideos(db, { dir, toUrl, makeFrame: noFrame, frameWaitMs: 10 });
  assert.deepEqual(videos.map((v) => v.title), ['AI research paper: 3 checks'], 'the folder card stays; the unpublished one is not shown');
  db.close();
});
