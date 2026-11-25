// A fresh approval answers an earlier refusal ("Held: ..." or "Not sent to X: ..."): its words go, from the post and from
// the platform's saved record. A "check your profile" warning and saved publish progress always stay. No network.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { saveAccount } from '../src/publishing/oauth.js';
import { makeImagePost, publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { approveImagePost, createImagePost, getImagePost, sendBackToReview } from '../src/imageposts/store.js';
import { savingRefusal } from '../src/imageposts/publish-notes.js';
import { publishAttention, publishStatus } from '../src/imageposts/publish-status.js';
import { conflict } from '../src/core/errors.js';

const secrets = { has: () => false, get: async () => null };
const workAi = async () => ({
  provider: 'fake', model: 'f', usd: 0,
  data: {
    title: 'Excel formula',
    slides: [
      { type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: 'Bas apni zarurat batao' },
      { type: 'steps', heading: 'Kaise', steps: ['Columns ke naam batao', 'Kya chahiye likho', 'Formula paste karo'] },
      { type: 'prompt', label: 'Copy karo', prompt: 'Column A mein naam, B mein sales hai. Har naam ka total nikalne ka Excel formula do.', note: null },
      { type: 'cta', headline: 'Save karo', sub: 'Follow karo' },
    ],
    caption: 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula sabse zyada use karte ho?',
    hashtags: ['#AI', '#Excel'],
  },
});
const HELD = 'Held: 0 source(s) removed, 0 changed, 1 could not be checked. Read the sources again before approving.';

// One rendered post; each case puts it back in review with its own saved columns.
const db = freshDb('ip-approve-clears');
const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
const { id } = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
await makeImagePost({ db, secrets, settings, postId: id, callAi: workAi, aiReady: true });

function inReview({ note = null, ig = null, fb = null } = {}) {
  const json = (v) => (v === null || typeof v === 'string' ? v : JSON.stringify(v));
  db.run(`UPDATE image_posts SET state = 'review', approved_hash = NULL, approved_at = NULL, last_error = ?, ig_state_json = ?, fb_state_json = ? WHERE id = ?`, note, json(ig), json(fb), id);
}
const columns = () => db.get('SELECT ig_state_json, fb_state_json FROM image_posts WHERE id = ?', id);

test('a held post approved again no longer says it was held, on the post or on the platform', async () => {
  inReview();
  await approveImagePost(db, id);
  await assert.rejects(savingRefusal(db, id, 'Instagram', async () => { sendBackToReview(db, id, HELD); throw conflict(HELD); }), /Held/);
  assert.equal(getImagePost(db, id).lastError, HELD);
  assert.equal(getImagePost(db, id).igState.failure.note, HELD);

  const post = await approveImagePost(db, id);
  assert.equal(post.state, 'approved');
  assert.equal(post.lastError, null);
  assert.deepEqual(post.igState, {});
  assert.deepEqual(publishAttention(post).notes, {});
});

test('"Not sent" from a post that changed after approval is gone once he approves it again', async () => {
  inReview();
  await approveImagePost(db, id);
  db.run('UPDATE image_posts SET approved_hash = ? WHERE id = ?', 'an-older-version', id);
  await assert.rejects(publishImagePostInstagram({ db, secrets, settings, postId: id, origin: 'https://laptop.tail1234.ts.net' }), /changed after it was approved/);
  assert.match(getImagePost(db, id).lastError, /^Not sent to Instagram: /);

  const post = await approveImagePost(db, id);
  assert.equal(post.lastError, null);
  assert.deepEqual(publishAttention(post).notes, {});
});

test('the refusal goes, the pictures already sent stay saved, and the platform still counts as tried', async () => {
  const refused = { note: 'Not sent to Facebook: Publishing is paused', check: false };
  inReview({ note: refused.note, fb: { photoIds: ['11', '22'], failure: refused } });
  const post = await approveImagePost(db, id);
  assert.equal(post.lastError, null);
  assert.deepEqual(post.fbState, { photoIds: ['11', '22'] });
  assert.deepEqual(publishStatus({ ...post, igPostedAt: '2026-11-25T04:00:00.000Z' }).missing, ['facebook']);
});

test('a "check your profile" warning stays', async () => {
  for (const note of [
    'Instagram publishing failed: no answer. Automatic retry is off. Check Instagram before resuming this post.',
    'Not sent to Instagram: Check your Instagram profile first',
    'Facebook publishing was interrupted; inspect the remote post before resuming. Jobs will not replay it automatically.',
  ]) {
    const ig = { failure: { note, check: true } };
    inReview({ note, ig });
    const post = await approveImagePost(db, id);
    assert.equal(post.lastError, note);
    assert.deepEqual(post.igState, ig);
  }
});

test('a platform that may already show the post keeps its refusal and all of its progress', async () => {
  const note = 'Not sent to Instagram: Publishing is paused';
  const ig = { items: ['1'], carouselId: 'c1', failure: { note, check: false } };
  const fb = { photoIds: ['1'], postSent: true, failure: { note: 'Not sent to Facebook: Publishing is paused', check: false } };
  inReview({ note, ig, fb });
  const post = await approveImagePost(db, id);
  assert.equal(post.lastError, note);
  assert.deepEqual(post.igState, ig);
  assert.deepEqual(post.fbState, fb);
});

test('a saved check flag keeps the record even when its words are a refusal', async () => {
  const ig = { failure: { note: 'Not sent to Instagram: Publishing is paused', check: true } };
  inReview({ ig });
  assert.deepEqual((await approveImagePost(db, id)).igState, ig);
});

test('a note that is not a refusal stays: a failed attempt, a render issue', async () => {
  for (const note of ['Instagram carousel picture 2 failed: Timeout', 'Render issue: slide 3 text is too long for the cover']) {
    const ig = { items: ['1'], failure: { note, check: false } };
    inReview({ note, ig });
    const post = await approveImagePost(db, id);
    assert.equal(post.lastError, note);
    assert.deepEqual(post.igState, ig);
  }
});

test('an unreadable saved column does not stop the approval and is left as it is', async () => {
  inReview({ note: HELD, ig: '{"carouselId":' });
  const post = await approveImagePost(db, id);
  assert.equal(post.state, 'approved');
  assert.equal(columns().ig_state_json, '{"carouselId":');
});
