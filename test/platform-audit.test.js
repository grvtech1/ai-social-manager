// Regression coverage for the credibility/reliability audit. All accounts and HTTP are fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { schedulePublishing, publishPost, reconcilePost, verifyScheduledPost, recordManualPost } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { insertEvidence, recheckEvidence, evidenceLinkTrusted } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { transport } from '../src/research/fetch.js';
import { contentChecks } from '../src/qc/checks.js';
import { publishedPosts } from '../src/analytics/learning.js';
import { nowIso } from '../src/core/util.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { composeStudio, studioCacheKey } from '../src/media/matte.js';

async function fixture(change = () => {}) {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected', account_name: 'Simulated channel', scopes: ['https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.upload'] }); // a channel connected for publishing has the upload scope
  const item = createContentItem(db, { title: 'Audit fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  change(pkg, db);
  const v = addVersion(db, item.id, pkg, { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { db, settings, item, v, pkg };
}

const secrets = { getJson: async () => ({ refresh_token: 'fake-refresh', access_token: 'fake-access', expires_at: Date.now() + 3600_000 }) };
function remote(t, value) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), method: options?.method ?? 'GET' });
    assert.match(String(url), /\/videos\?part=status/);
    const video = typeof value === 'function' ? value() : value;
    return Response.json({ items: video ? [{ id: 'auditVideo1', ...video }] : [] });
  });
  return calls;
}

test('multi-platform scheduling rolls back jobs, posts and audit if the second account fails', async () => {
  const { db, settings, item } = await fixture();
  const audits = db.get('SELECT COUNT(*) n FROM audit_log').n;
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['youtube', 'instagram'] }), /not connected/);
  assert.equal(db.get('SELECT COUNT(*) n FROM posts').n, 0);
  assert.equal(db.get("SELECT COUNT(*) n FROM jobs WHERE type = 'publish.post'").n, 0);
  assert.equal(db.get('SELECT COUNT(*) n FROM audit_log').n, audits);
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['youtube', 'youtube'] }), /only once/);
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_basic', 'instagram_business_content_publish'] });
  assert.equal(schedulePublishing(db, settings, item.id, { platforms: ['youtube', 'instagram'] }).length, 2);
});

for (const [privacy, expected] of [['private', 'uploaded_private'], ['unlisted', 'uploaded_unlisted'], ['public', 'published']]) {
  test(`publish records remote ${privacy} accurately and only public enters the learning pool`, async (t) => {
    const { db, settings, item } = await fixture();
    const calls = remote(t, { status: { privacyStatus: privacy, uploadStatus: 'processed' } });
    const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
    db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'auditVideo1' }), postId);
    const result = await publishPost({ db, settings, secrets, postId });
    assert.equal(result.state, expected);
    const post = db.get('SELECT * FROM posts WHERE id = ?', postId);
    assert.equal(Boolean(post.published_at), privacy === 'public');
    assert.equal(publishedPosts(db).length, privacy === 'public' ? 1 : 0);
    assert.equal(calls.length, 1);
    assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: ['youtube'] }), /Already posted/);
  });
}

test('private legacy uploads with imported metrics do not steer public-content recommendations', async () => {
  const { db, item } = await fixture();
  const post = recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/auditVideo1' });
  db.run("UPDATE posts SET state = 'uploaded_private' WHERE id = ?", post.id);
  assert.equal(publishedPosts(db).length, 0);
});

test('requested YouTube schedule is not proof: actual remote schedule controls verification', async (t) => {
  const { db, settings, item } = await fixture();
  const requested = new Date(Date.now() + 7200_000).toISOString();
  let actual = null;
  remote(t, () => ({ status: { privacyStatus: 'private', uploadStatus: 'processed', ...(actual ? { publishAt: actual } : {}) } }));
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'], at: requested });
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'auditVideo1', publishAt: requested }), postId);
  assert.equal((await publishPost({ db, settings, secrets, postId })).state, 'uploaded_private');
  actual = new Date(Date.now() + 10_800_000).toISOString();
  assert.equal((await reconcilePost({ db, settings, secrets, postId })).state, 'scheduled_remote');
  const check = db.get("SELECT run_after FROM jobs WHERE type = 'publish.verify' ORDER BY created_at DESC LIMIT 1");
  assert.equal(check.run_after, new Date(Date.parse(actual) + 600_000).toISOString());
  assert.throws(() => recordManualPost(db, item.id, { platform: 'youtube', url: 'https://www.youtube.com/shorts/otherVideo1' }), /already recorded/);
});

test('processing is bounded and a missing known remote ID never causes a duplicate upload', async (t) => {
  const { db, settings, item } = await fixture();
  let response = { status: { privacyStatus: 'public', uploadStatus: 'uploaded' }, processingDetails: { processingStatus: 'processing' } };
  const calls = remote(t, () => response);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run("UPDATE posts SET state = 'processing_remote', remote_id = 'auditVideo1', upload_session_json = ? WHERE id = ?", JSON.stringify({ videoId: 'auditVideo1', processingChecks: 10 }), postId);
  assert.equal((await verifyScheduledPost({ db, settings, secrets, postId })).state, 'processing_remote');
  assert.equal((await verifyScheduledPost({ db, settings, secrets, postId })).state, 'needs_reconciliation');
  assert.equal(db.get('SELECT published_at FROM posts WHERE id = ?', postId).published_at, null);
  response = null;
  assert.equal((await reconcilePost({ db, settings, secrets, postId })).state, 'needs_reconciliation');
  assert.ok(calls.every((c) => c.method === 'GET'));
  response = { status: { privacyStatus: 'public', uploadStatus: 'processed' } };
  assert.equal((await reconcilePost({ db, settings, secrets, postId })).state, 'published');
});

function evidence(db) {
  // Public literal IP avoids DNS/network. fetch itself is mocked before any use.
  const item = { url: 'https://93.184.216.34/article', title: 'Fixture source', publisher: 'Fixture publisher', trust_tier: 'primary', summary: 'Source body', content_hash: 'original' };
  return insertEvidence(db, item, heuristicExtract(item));
}

test('blocked and missing evidence cannot pass freshness; blocked fetch preserves successful-check time', async (t) => {
  const { db, settings, pkg } = await fixture();
  const ev = evidence(db);
  const previous = '2026-01-01T00:00:00.000Z';
  db.run('UPDATE evidence SET last_checked_at = ? WHERE id = ?', previous, ev.id);
  t.mock.method(globalThis, 'fetch', async () => new Response('Blocked', { status: 403 }));
  const report = await recheckEvidence(db, [ev.id, 'missing-evidence']);
  assert.equal(report.unverifiable.length, 2);
  assert.equal(report.ok.length, 0);
  const row = db.get('SELECT * FROM evidence WHERE id = ?', ev.id);
  assert.equal(row.last_checked_at, previous);
  pkg.timeSensitive = true;
  pkg.sources = [{ ...pkg.sources[0], id: 's1', evidenceId: ev.id, publishedAt: nowIso() }];
  assert.equal(contentChecks(pkg, { settings, evidence: [row] }).find((c) => c.id === 'sources.fresh').status, 'fail');
  assert.equal(contentChecks(pkg, { settings, evidence: [] }).find((c) => c.id === 'sources.fresh').status, 'fail');
  assert.equal(contentChecks(pkg, { settings, evidence: [{ ...row, check_note: null, last_checked_at: nowIso() }] }).find((c) => c.id === 'sources.fresh').status, 'pass');
});

test('time-sensitive publishing holds uncheckable evidence before any platform request', async (t) => {
  let ev;
  const { db, settings, item } = await fixture((pkg, db) => {
    ev = evidence(db);
    pkg.timeSensitive = true;
    pkg.sources = [{ ...pkg.sources[0], id: 's1', evidenceId: ev.id }];
  });
  const calls = [];
  const platformCalls = [];
  // The source re-check reads the page through the research transport; a platform call would go through fetch.
  t.mock.method(transport, 'get', async (url) => { calls.push(String(url)); return new Response('Blocked', { status: 429 }); });
  t.mock.method(globalThis, 'fetch', async (url) => { platformCalls.push(String(url)); return new Response('Blocked', { status: 429 }); });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  assert.deepEqual(await publishPost({ db, settings, secrets, postId }), { held: true });
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'held_for_review');
  assert.equal(db.get('SELECT approved_version_id FROM content_items WHERE id = ?', item.id).approved_version_id, null);
  assert.deepEqual(calls, [ev.url]);
  assert.deepEqual(platformCalls, [], 'no platform request before the hold');
});

test('a failed QC rerun invalidates an earlier approval before publishing', async (t) => {
  const { db, settings, item } = await fixture();
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('No external request is allowed'); });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  // Deliberately use the same timestamp: the later inserted report must win.
  db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) SELECT 'audit-failed-qc', content_id, version_id, render_id, 'fail', ?, created_at FROM qc_reports LIMIT 1", JSON.stringify([{ id: 'sources.fresh', status: 'fail' }]));
  assert.deepEqual(await publishPost({ db, settings, secrets, postId }), { held: true });
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', postId).state, 'held_for_review');
  assert.equal(db.get('SELECT approved_version_id FROM content_items WHERE id = ?', item.id).approved_version_id, null);
});

test('a private auto-upload consumes the daily automation limit even without a public timestamp', async (t) => {
  const { db, item, pkg } = await fixture();
  const settings = settingsFor(db, { publishing: { mode: 'auto', auto: { enabled: true, maxPerDay: 1 } } });
  const calls = remote(t, { status: { privacyStatus: 'private', uploadStatus: 'processed' } });
  const [first] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'], mode: 'auto' });
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'auditVideo1' }), first);
  await publishPost({ db, settings, secrets, postId: first });
  const next = createContentItem(db, { title: 'Second auto post', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, next.id, pkg, { createdBy: 'test' });
  await fakeRenderAndQc(db, next.id, version.id);
  await approve(db, next.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [second] = schedulePublishing(db, settings, next.id, { platforms: ['youtube'], mode: 'auto' });
  await assert.rejects(publishPost({ db, settings, secrets, postId: second }), /Auto-publish limit reached/);
  assert.equal(calls.length, 1, 'the second job must pause before contacting YouTube');
  assert.equal(db.get('SELECT state FROM posts WHERE id = ?', second).state, 'scheduled');
});

test('a second unchanged fetch cannot erase a disputed evidence flag', async (t) => {
  const { db } = await fixture();
  const ev = evidence(db);
  t.mock.method(transport, 'get', async () => new Response('<article>Evidence text</article>', { status: 200 }));
  await recheckEvidence(db, [ev.id]);
  db.run("UPDATE evidence SET status = 'disputed' WHERE id = ?", ev.id);
  const report = await recheckEvidence(db, [ev.id]);
  assert.equal(report.ok.length, 0);
  assert.equal(report.changed.length, 1);
  assert.equal(db.get('SELECT status FROM evidence WHERE id = ?', ev.id).status, 'disputed');
});

test('approval refuses an old version if a newer review arrives during asynchronous hashing', async () => {
  const { db, item, pkg } = await fixture();
  const first = addVersion(db, item.id, pkg, { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, first.id);
  const pending = approve(db, item.id, { reviewer: 'owner', versionId: first.id, acknowledged: ['disclosure.ai'] });
  const next = addVersion(db, item.id, { ...pkg, language: 'hinglish' }, { createdBy: 'test' });
  db.run("UPDATE content_items SET state = 'review_required' WHERE id = ?", item.id);
  await assert.rejects(pending, /changed while approval/);
  assert.equal(currentVersion(db, item.id).id, next.id);
  assert.equal(db.get("SELECT COUNT(*) n FROM approvals WHERE decision = 'approved' AND revoked_at IS NULL").n, 0);
});

test('feed trust does not confuse unrelated sites on a shared public suffix', () => {
  const db = { get: () => ({ url: 'https://publisher.co.uk/rss' }) };
  assert.equal(evidenceLinkTrusted(db, { source_id: 's', url: 'https://attacker.co.uk/page' }), false);
  assert.equal(evidenceLinkTrusted(db, { source_id: 's', url: 'https://www.publisher.co.uk/page' }), true);
});

test('studio cache changes with colour profile and brand backdrop; invalid profiles are rejected', () => {
  const settings = settingsFor(freshDb());
  const key = studioCacheKey('clip-hash', settings);
  assert.equal(key, studioCacheKey('clip-hash', settings, 'neutral'));
  assert.notEqual(key, studioCacheKey('clip-hash', settings, 'crisp'));
  settings.brand.colors.accent = '#cc2200';
  assert.notEqual(key, studioCacheKey('clip-hash', settings));
  assert.throws(() => studioCacheKey('clip-hash', settings, 'invalid'), /Unknown/);
});

test('real studio encoding converts full-range Rec.601, keeps neutral colour and copies audio', async () => {
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'audit-colour-'));
  const src = path.join(dir, 'source.mp4'), mask = path.join(dir, 'mask.mkv'), bg = path.join(dir, 'bg.png'), out = path.join(dir, 'result.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xd08060:s=160x284:r=30:d=1', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', '-vf', 'scale=out_color_matrix=smpte170m:out_range=pc,format=yuvj420p', '-colorspace', 'smpte170m', '-color_range', 'pc', '-c:v', 'libx264', '-crf', '12', '-c:a', 'aac', '-shortest', src]);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=white:s=160x284:r=15:d=1', '-vf', 'format=gray', '-c:v', 'ffv1', mask]);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=160x284', '-frames:v', '1', bg]);
  await composeStudio({ dir, video: src, matte: mask, backdrop: bg, out });
  const metadata = await probe(out);
  const video = metadata.streams.find((s) => s.codec_type === 'video');
  assert.equal(video.color_space, 'bt709');
  assert.equal(video.color_range, 'tv');
  assert.equal(Number(video.nb_frames), 30);
  const pixels = async (file, name) => {
    const raw = path.join(dir, name);
    // Decode to display RGB before downsampling. Resizing YUV directly to 1x1 changes
    // the chroma/range conversion on FFmpeg 6.1.1 and gives a false colour-drift alarm.
    await ffmpeg(['-i', file, '-vf', 'format=rgb24,scale=1:1', '-frames:v', '1', '-f', 'rawvideo', raw]);
    return [...fs.readFileSync(raw)];
  };
  const before = await pixels(src, 'before.rgb'), after = await pixels(out, 'after.rgb');
  assert.ok(before.every((v, i) => Math.abs(v - [208, 128, 96][i]) <= 3), `Known source colour: ${before}`);
  assert.ok(before.every((v, i) => Math.abs(v - after[i]) <= 6), `Neutral RGB drift: ${before} -> ${after}`);
  // Negative control: deliberately mislabel limited-range samples as full-range.
  // The same display-RGB oracle must reject that actual colour error.
  const wrong = path.join(dir, 'wrong-range.mp4');
  await ffmpeg(['-i', out, '-c', 'copy', '-bsf:v', 'h264_metadata=video_full_range_flag=1', '-color_range', 'pc', wrong]);
  const mislabelled = await pixels(wrong, 'wrong.rgb');
  assert.ok(before.some((v, i) => Math.abs(v - mislabelled[i]) > 6), `Wrong-range negative control not detected: ${mislabelled}`);
  for (const [file, name] of [[src, 'before.aac'], [out, 'after.aac']]) await ffmpeg(['-i', file, '-map', '0:a:0', '-c:a', 'copy', '-f', 'adts', path.join(dir, name)]);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'before.aac')), fs.readFileSync(path.join(dir, 'after.aac')));
  await ffmpeg(['-v', 'error', '-i', out, '-f', 'null', '-']);
});
