// publishImagePostAll: one action that queues Instagram and Facebook together.
// No network, no rendering: a fake AI makes the slides; enqueue() writes to SQLite (no real publish).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { makeImagePost, publishImagePostAll } from '../src/imageposts/jobs.js';
import { approveImagePost, createImagePost, getImagePost, markPosted } from '../src/imageposts/store.js';

const secrets = { has: () => false, get: async () => null };
const workAi = async () => ({
  provider: 'fake', model: 'f', usd: 0,
  data: {
    title: 'AI Post',
    slides: [
      { type: 'cover', badge: 'AI TRICK', hook: '*ChatGPT* se kaam karo', sub: 'Free mein' },
      { type: 'steps', heading: 'Steps', steps: ['ChatGPT khollo', 'Question likho', 'Copy karo'] },
      { type: 'prompt', label: 'Prompt', prompt: 'Mujhe Excel formula chahiye.', note: null },
      { type: 'cta', headline: 'Follow karo', sub: 'Aur batao' },
    ],
    caption: 'ChatGPT se AI tricks seekho.',
    hashtags: ['#AI', '#ChatGPT'],
  },
});

const IG = { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null };
const FB = { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], token_expires_at: null, last_error: null };
const ORIGIN = 'https://laptop.tail1234.ts.net';

async function approvedPost(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const post = createImagePost(db, { kind: 'work', title: 'AI Post', theme: 'AI tricks' });
  await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  await approveImagePost(db, post.id);
  return { db, settings, post };
}

test('enqueues both IG and FB when both are ready', async () => {
  const { db, settings, post } = await approvedPost('pa-both');
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  const result = publishImagePostAll(db, settings, post.id, { origin: ORIGIN });
  assert.deepEqual(result.platforms, ['instagram', 'facebook']);
  assert.equal(result.ig.type, 'imagepost.publish');
  assert.equal(result.fb.type, 'imagepost.publish_facebook');
  assert.equal(result.ig.status, 'queued');
  assert.equal(result.fb.status, 'queued');
  db.close();
});

test('enqueues only IG when only IG is ready', async () => {
  const { db, settings, post } = await approvedPost('pa-ig-only');
  saveAccount(db, 'instagram', IG);
  // No Facebook connected
  const result = publishImagePostAll(db, settings, post.id, { origin: ORIGIN });
  assert.deepEqual(result.platforms, ['instagram']);
  assert.ok(result.ig, 'ig job returned');
  assert.equal(result.fb, undefined, 'no fb job');
  db.close();
});

test('enqueues only FB when only FB is ready', async () => {
  const { db, settings, post } = await approvedPost('pa-fb-only');
  saveAccount(db, 'facebook', FB);
  // No Instagram connected; no tunnel either
  const result = publishImagePostAll(db, settings, post.id, { origin: null });
  assert.deepEqual(result.platforms, ['facebook']);
  assert.ok(result.fb, 'fb job returned');
  assert.equal(result.ig, undefined, 'no ig job');
  db.close();
});

test('skips IG when already posted; enqueues only FB', async () => {
  const { db, settings, post } = await approvedPost('pa-ig-done');
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  markPosted(db, post.id, { platform: 'instagram', url: null, actor: 'publisher' });
  const result = publishImagePostAll(db, settings, post.id, { origin: ORIGIN });
  assert.deepEqual(result.platforms, ['facebook']);
  assert.ok(result.fb);
  assert.equal(result.ig, undefined);
  db.close();
});

test('skips FB when already posted; enqueues only IG', async () => {
  const { db, settings, post } = await approvedPost('pa-fb-done');
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  markPosted(db, post.id, { platform: 'facebook', url: null, actor: 'publisher' });
  const result = publishImagePostAll(db, settings, post.id, { origin: ORIGIN });
  assert.deepEqual(result.platforms, ['instagram']);
  assert.ok(result.ig);
  assert.equal(result.fb, undefined);
  db.close();
});

test('pressing twice returns the same jobs — no double-post', async () => {
  const { db, settings, post } = await approvedPost('pa-idempotent');
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  const first = publishImagePostAll(db, settings, post.id, { origin: ORIGIN });
  const second = publishImagePostAll(db, settings, post.id, { origin: ORIGIN });
  assert.equal(first.ig.id, second.ig.id, 'same IG job');
  assert.equal(first.fb.id, second.fb.id, 'same FB job');
  db.close();
});

test('throws when neither platform is ready', async () => {
  const { db, settings, post } = await approvedPost('pa-neither');
  // No accounts connected
  await assert.rejects(
    async () => publishImagePostAll(db, settings, post.id, { origin: null }),
    (err) => { assert.ok(err.status === 409 || err.code === 'missing_requirement' || err.code === 'conflict'); return true; },
  );
  db.close();
});

test('throws when both are already posted everywhere', async () => {
  const { db, settings, post } = await approvedPost('pa-all-done');
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  markPosted(db, post.id, { platform: 'instagram', url: null, actor: 'publisher' });
  markPosted(db, post.id, { platform: 'facebook', url: null, actor: 'publisher' });
  await assert.rejects(
    async () => publishImagePostAll(db, settings, post.id, { origin: ORIGIN }),
    /already published everywhere/,
  );
  db.close();
});

test('throws if post is not approved', async () => {
  const db = freshDb('pa-not-approved');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  const post = createImagePost(db, { kind: 'work', title: 'x', theme: 'x' });
  // post.state is 'generating' — not approved
  await assert.rejects(
    async () => publishImagePostAll(db, settings, post.id, { origin: ORIGIN }),
    /Approve the post first/,
  );
  db.close();
});

test('IG and FB failures are independent: job types match the platform', async () => {
  // Verifies the jobs are for the right platform so a failure of one cannot cancel the other.
  const { db, settings, post } = await approvedPost('pa-independent');
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  const result = publishImagePostAll(db, settings, post.id, { origin: ORIGIN });
  const payload = (j) => JSON.parse(db.get('SELECT payload_json FROM jobs WHERE id = ?', j.id).payload_json);
  assert.equal(payload(result.ig).postId, post.id);
  assert.equal(payload(result.fb).postId, post.id);
  // Different idempotency keys prove they are independent jobs
  const igJob = db.get('SELECT idempotency_key FROM jobs WHERE id = ?', result.ig.id);
  const fbJob = db.get('SELECT idempotency_key FROM jobs WHERE id = ?', result.fb.id);
  assert.notEqual(igJob.idempotency_key, fbJob.idempotency_key);
  db.close();
});

// ---- Phase 09 step 3a (D3): a single picture made by the app is never published everywhere ----

test('RED 3a: Publish everywhere refuses an approved single (409) and queues no job, even with both platforms ready', async () => {
  const db = freshDb('pa-single');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' }, imagePosts: { designTools: true } });
  saveAccount(db, 'instagram', IG);
  saveAccount(db, 'facebook', FB);
  const { approvedSingle } = await import('./imageposts-single-helpers.js');
  const { single } = await approvedSingle(db, { stamp: 'pa' });
  assert.equal(single.state, 'approved');
  assert.throws(() => publishImagePostAll(db, settings, single.id, { origin: ORIGIN }), (err) => err.status === 409 && err.message === 'A single picture is not a carousel');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type LIKE 'imagepost.publish%'").n, 0);
  db.close();
});
