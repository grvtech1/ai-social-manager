// Shared set-up for the "never post a Reel twice" tests: an approved video with a scheduled Instagram or Facebook post,
// and the two platforms simulated by standing in for fetch. These tests never contact Instagram or Facebook.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve, activeApproval, getVersion } from '../src/content/store.js';
import { chooseCover } from '../src/media/cover-choice.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { claimNext } from '../src/jobs/queue.js';

const IG_USER = '42';
const FB_PAGE = '111';
const LATER = () => new Date(Date.now() + 3600_000 * 24);
const FB_PUBLISHED = Object.freeze({ video_status: 'ready', publishing_phase: { status: 'complete', publish_status: 'published' } });

export const secrets = {
  has: () => false,
  get: async () => null,
  getJson: async (k) => ({
    instagram_tokens: { access_token: 'ig-token', user_id: IG_USER, expires_at: Date.now() + 3600_000 },
    facebook_tokens: { page_token: 'fb-token', page_id: FB_PAGE, page_name: 'Page' },
    youtube_tokens: { refresh_token: 'r', access_token: 'yt-token', expires_at: Date.now() + 3600_000 },
  })[k] ?? null,
};

/** What reaches a platform and could end up as a post: nothing of this may happen when in doubt. */
const SENDS = Object.freeze(['ig.create', 'ig.upload', 'ig.publish', 'fb.start', 'fb.upload', 'fb.finish']);

function routeOf(method, url) {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'rupload.facebook.com') return pathname.startsWith('/ig-api-upload/') ? 'ig.upload' : 'fb.upload';
  const [, , first, second] = pathname.split('/');
  if (hostname === 'graph.instagram.com') {
    if (second === 'media_publish') return 'ig.publish';
    if (second === 'content_publishing_limit') return 'ig.quota';
    if (second === 'media') return method === 'POST' ? 'ig.create' : 'ig.search';
    return (searchParams.get('fields') ?? '').startsWith('status_code') ? 'ig.status' : `ig.media:${first}`;
  }
  if (hostname === 'graph.facebook.com') {
    if (second === 'video_reels') return method === 'POST' ? 'fb.phase' : 'fb.search';
    return second === 'thumbnails' ? 'fb.cover' : 'fb.status';
  }
  if (hostname === 'www.googleapis.com') return pathname.endsWith('/videos') ? 'yt.status' : 'yt.other';
  return 'unknown';
}

/**
 * The simulated platforms. Tests change the returned object between steps:
 * `containers` (id → status_code), `search` / `status` ({ http, body } overrides), `media` (recent posts),
 * `publishFails` (HTTP status of the media_publish answer), `fbStatus` (a Reel's status object).
 */
export function fakePlatforms(t) {
  const world = {
    calls: [], containers: { 'ctr-new': 'FINISHED' }, media: [], search: null, status: null, publishFails: null,
    fbStatus: FB_PUBLISHED, fbReels: [],
  };
  const answer = (o, fallback) => (o ? Response.json(o.body ?? { error: { message: 'simulated failure', code: 100 } }, { status: o.http ?? 200 }) : Response.json(fallback));
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    let route = routeOf(init.method ?? 'GET', u);
    if (route === 'fb.phase') route = new URLSearchParams(String(init.body)).get('upload_phase') === 'start' ? 'fb.start' : 'fb.finish';
    init.body?.destroy?.();
    world.calls.push(route);
    await world.onCall?.(route); // may hold the answer back, while the test does something in between
    const last = new URL(u).pathname.split('/').at(-1);
    if (route === 'ig.create' && world.createFails) return Response.json({ error: { message: 'refused', code: 100 } }, { status: world.createFails });
    if (route === 'ig.create') return Response.json({ id: 'ctr-new' });
    if (['ig.upload', 'fb.upload', 'fb.finish', 'fb.cover'].includes(route)) return Response.json({ success: true });
    if (route === 'ig.status') return answer(world.status, { status_code: world.containers[last], status: world.containers[last] });
    if (route === 'ig.search') return answer(world.search, { data: world.media });
    if (route === 'ig.quota') return Response.json({ data: [{ quota_usage: 0, config: { quota_total: 100 } }] });
    if (route === 'ig.publish') return world.publishFails ? Response.json({ error: { message: 'server error', code: 100 } }, { status: world.publishFails }) : Response.json({ id: 'media-new' });
    if (route.startsWith('ig.media:')) return Response.json({ id: last, permalink: `https://www.instagram.com/reel/${last}/` });
    if (route === 'fb.start') return Response.json({ video_id: '9002' });
    // A Reel started during the test (9002) is published as soon as asked; `fbStatus` / `status` describe an earlier one.
    if (route === 'fb.status') return last === '9002' ? Response.json({ status: FB_PUBLISHED, permalink_url: '/reel/9002/' }) : answer(world.status, { status: world.fbStatus, permalink_url: `/reel/${last}/` });
    if (route === 'fb.search') return answer(world.search, { data: world.fbReels });
    if (route === 'yt.status') return Response.json({ items: world.ytVideo ? [world.ytVideo] : [] });
    throw new Error(`Unexpected request in a test: ${u}`);
  });
  world.count = (route) => world.calls.filter((c) => c === route).length;
  world.sent = () => world.calls.filter((c) => SENDS.includes(c));
  return world;
}

export const postRow = (db, postId) => db.get('SELECT * FROM posts WHERE id = ?', postId);
export const jobsOf = (db, type, postId) => db.all("SELECT * FROM jobs WHERE type = ? AND json_extract(payload_json, '$.postId') = ? ORDER BY created_at", type, postId);
export const captionOf = (db, postId) => getVersion(db, postRow(db, postId).version_id).package.platforms.instagram.caption;
export const saveRaw = (db, postId, raw) => db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', raw, postId);

/** An approved video with one scheduled post on `platform`. */
export async function reelPost(name, platform = 'instagram') {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_content_publish'] });
  saveAccount(db, 'facebook', { status: 'connected', account_id: FB_PAGE, scopes: ['pages_manage_posts'] });
  saveAccount(db, 'youtube', { status: 'connected', scopes: [] });
  const item = createContentItem(db, { title: 'Agents', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: [platform] });
  return { db, settings, item, postId, approval: activeApproval(db, item.id) };
}

/** The post as a try that ran out of retries leaves it: failed, its saved progress kept, no job waiting. */
export function failedTry(db, postId, session) {
  db.run("UPDATE posts SET state = 'failed', attempts = 1, upload_session_json = ? WHERE id = ?", JSON.stringify(session), postId);
  db.run("INSERT INTO publish_attempts (post_id, attempt_no, started_at, finished_at, outcome) VALUES (?, 1, ?, ?, 'failed')", postId, new Date().toISOString(), new Date().toISOString());
  db.run("UPDATE jobs SET status = 'failed' WHERE type = 'publish.post' AND json_extract(payload_json, '$.postId') = ?", postId);
}

/** He chooses a cover in Studio and approves the same video again: the new approval carries that cover. */
export async function approveWithNewCover({ db, item, approval }) {
  const run = '20261022T010000Z';
  const dir = path.join(db.get('SELECT dir FROM renders WHERE id = ?', approval.render_id).dir, 'covers', run);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cover-1A-pro.png'), 'FAKE-COVER');
  fs.writeFileSync(path.join(dir, 'cover-1A-pro.upload.jpg'), 'FAKE-COVER-JPEG'); // newer than the picture: no FFmpeg run
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: 'Line', take: 'take.mp4', candidates: [{ id: '1A', look: 'pro', file: 'cover-1A-pro.png', t: 5, issues: [] }] }));
  db.run('UPDATE approvals SET revoked_at = ? WHERE id = ?', new Date().toISOString(), approval.id);
  db.run("UPDATE content_items SET approved_version_id = NULL, state = 'review_required' WHERE id = ?", item.id);
  chooseCover(db, approval.render_id, { run, id: '1A' });
  await approve(db, item.id, { reviewer: 'owner', versionId: approval.version_id, acknowledged: ['disclosure.ai'] });
}

/** Run the post's next queued publish job the way the worker does (claimed, with its attempt count). */
export async function runPublishJob({ db, settings, postId }) {
  const job = claimNext(db, 'test-worker', 60_000, LATER());
  if (job?.type !== 'publish.post') throw new Error(`Expected a publish job, got ${job?.type ?? 'none'}`);
  const outcome = await publishPost({ db, secrets, settings, postId, job }).then((result) => ({ result }), (error) => ({ error }));
  db.run("UPDATE jobs SET status = ? WHERE id = ? AND status = 'running'", outcome.error ? 'failed' : 'succeeded', job.id);
  return outcome;
}
