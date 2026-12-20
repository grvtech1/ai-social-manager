// The chosen cover is approved with the video (14 Oct security review): approval keeps its sha256, a cover changed
// afterwards holds the post until he approves again, and nothing changes the cover while it is being published.
// All accounts and HTTP are fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeRenderAndQc, freshDb, settingsFor } from './helpers.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { chooseCover, clearCover } from '../src/media/cover-choice.js';
import { sha256File } from '../src/core/util.js';
import { svgToPng } from '../src/media/slides.js';

const RUN = '20261014T020000Z';
const secrets = { getJson: async () => ({ refresh_token: 'fake-refresh', access_token: 'fake-access', expires_at: Date.now() + 3600_000 }) };

async function approvedVideo({ chooseBefore, cropBefore = false }) {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'youtube', { status: 'connected', scopes: ['https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.upload'] });
  const item = createContentItem(db, { title: 'Cover approval', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  const dir = path.join(db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir, 'covers', RUN);
  fs.mkdirSync(dir, { recursive: true });
  const candidates = [['1A', 'pro', '#d33'], ['1B', 'blast', '#3d3']].map(([id, look, fill]) => {
    fs.writeFileSync(path.join(dir, `cover-${id}-${look}.png`), svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="${fill}"/></svg>`));
    return { id, look, file: `cover-${id}-${look}.png`, t: 5, issues: [] };
  });
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: 'AI *fix*', take: 'take.mp4', candidates }));
  if (chooseBefore) chooseCover(db, renderId, { run: RUN, id: '1A' });
  const crops = cropBefore ? addCropsRun(path.dirname(dir)) : null;
  if (crops) chooseCover(db, renderId, { run: crops.run, id: '1B' });
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return { db, settings, item, renderId, dir, crops };
}

function fakeYoutube(t) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const u = String(url);
    calls.push({ url: u, method: options?.method ?? 'GET' });
    if (u.includes('/thumbnails/set')) return Response.json({ error: { code: 403, message: 'forbidden', errors: [{ reason: 'forbidden' }] } }, { status: 403 });
    assert.match(u, /\/videos\?part=status/);
    return Response.json({ items: [{ id: 'coverVideo1', status: { privacyStatus: 'public', uploadStatus: 'processed' } }] });
  });
  return calls;
}

test('approval keeps the chosen cover\'s sha256, or none when no cover was chosen', async () => {
  const chosen = await approvedVideo({ chooseBefore: true });
  const sha = chosen.db.get('SELECT cover_sha256 FROM approvals ORDER BY created_at DESC LIMIT 1').cover_sha256;
  assert.equal(sha, await sha256File(path.join(chosen.dir, 'cover-1A-pro.png')));
  chosen.db.close();
  const none = await approvedVideo({ chooseBefore: false });
  assert.equal(none.db.get('SELECT cover_sha256 FROM approvals ORDER BY created_at DESC LIMIT 1').cover_sha256, null);
  none.db.close();
});

test('a cover changed after approval holds the post until he approves again', async (t) => {
  const { db, settings, item, renderId } = await approvedVideo({ chooseBefore: true });
  fakeYoutube(t);
  chooseCover(db, renderId, { run: RUN, id: '1B' }); // a different cover after approval
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'coverVideo1' }), postId);
  assert.deepEqual(await publishPost({ db, settings, secrets, postId }), { held: true });
  const post = db.get('SELECT state, last_error, recovery_hint FROM posts WHERE id = ?', postId);
  assert.equal(post.state, 'held_for_review');
  assert.match(post.last_error, /cover was changed after approval/);
  assert.match(post.recovery_hint, /no new render/);
  assert.equal(db.get("SELECT revoked_reason FROM approvals WHERE content_id = ? AND decision = 'approved'", item.id).revoked_reason, 'cover changed after approval');
  db.close();
});

test('going back to the automatic cover after approval also holds the post', async (t) => {
  const { db, settings, item, renderId } = await approvedVideo({ chooseBefore: true });
  fakeYoutube(t);
  clearCover(db, renderId);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'coverVideo1' }), postId);
  assert.deepEqual(await publishPost({ db, settings, secrets, postId }), { held: true });
  db.close();
});

test('the approved cover is sent as the thumbnail; YouTube\'s refusal is a note and the video still goes out', async (t) => {
  const { db, settings, item } = await approvedVideo({ chooseBefore: true });
  const calls = fakeYoutube(t);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'coverVideo1' }), postId);
  const result = await publishPost({ db, settings, secrets, postId });
  assert.equal(result.state, 'published');
  assert.equal(calls.filter((c) => c.url.includes('/thumbnails/set')).length, 1, 'the chosen cover was offered once');
  const session = JSON.parse(db.get('SELECT upload_session_json FROM posts WHERE id = ?', postId).upload_session_json);
  assert.match(session.thumbnail, /^refused:/);
  db.close();
});

test('no cover chosen: nothing is sent to YouTube as a thumbnail', async (t) => {
  const { db, settings, item } = await approvedVideo({ chooseBefore: false });
  const calls = fakeYoutube(t);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'coverVideo1' }), postId);
  assert.equal((await publishPost({ db, settings, secrets, postId })).state, 'published');
  assert.equal(calls.filter((c) => c.url.includes('/thumbnails/set')).length, 0);
  db.close();
});

test('while the video is being published its cover cannot be changed', async () => {
  const { db, item, renderId } = await approvedVideo({ chooseBefore: true });
  db.run("UPDATE content_items SET state = 'uploading' WHERE id = ?", item.id);
  assert.throws(() => chooseCover(db, renderId, { run: RUN, id: '1B' }), (err) => err.status === 409);
  assert.throws(() => clearCover(db, renderId), (err) => err.status === 409);
  db.close();
});

// D4 (P09 step 3c): the three crops are candidates 1A-1C of one run in the "bold" look, each with its crop name.
function addCropsRun(runsDir) {
  const run = '20261014T030000Z';
  const dir = path.join(runsDir, run);
  fs.mkdirSync(dir, { recursive: true });
  const candidates = [['1A', 'close', '#a33'], ['1B', 'medium', '#33a'], ['1C', 'wide', '#3a3']].map(([id, crop, fill]) => {
    fs.writeFileSync(path.join(dir, `cover-${id}-bold.png`), svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="${fill}"/></svg>`));
    return { id, look: 'bold', crop, file: `cover-${id}-bold.png`, t: 5, issues: [] };
  });
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: '12 *fix*', take: 'take.mp4', crops: true, candidates }));
  return { run, dir };
}

test('a crop chosen after approval holds the post until he approves again, as any other cover does', async (t) => {
  const { db, settings, item, renderId, dir } = await approvedVideo({ chooseBefore: true });
  fakeYoutube(t);
  const crops = addCropsRun(path.dirname(dir));
  const choice = chooseCover(db, renderId, { run: crops.run, id: '1C' });
  assert.deepEqual([choice.id, choice.look], ['1C', 'bold']);
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ videoId: 'coverVideo1' }), postId);
  assert.deepEqual(await publishPost({ db, settings, secrets, postId }), { held: true });
  assert.match(db.get('SELECT last_error FROM posts WHERE id = ?', postId).last_error, /cover was changed after approval/);
  assert.equal(db.get("SELECT revoked_reason FROM approvals WHERE content_id = ? AND decision = 'approved'", item.id).revoked_reason, 'cover changed after approval');
  db.close();
});

test('a crop chosen before approval is the approved cover: its sha256 is kept', async () => {
  const { db, crops } = await approvedVideo({ chooseBefore: false, cropBefore: true });
  const sha = db.get('SELECT cover_sha256 FROM approvals ORDER BY created_at DESC LIMIT 1').cover_sha256;
  assert.equal(sha, await sha256File(path.join(crops.dir, 'cover-1B-bold.png')));
  db.close();
});
