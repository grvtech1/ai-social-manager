// A post whose stored state reads 'published' can still be missing a platform (Facebook went out, Instagram did not).
// publishStatus() is a derived, read-only view of that: nothing here changes the stored state machine.
// A platform counts as selected once it has a posted time or link, saved progress, or a failure naming it; YouTube is
// posted by hand and is never "missing".
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';           // first: a throw-away data folder, also when run directly
import { publishAttention, publishStatus } from '../src/imageposts/publish-status.js';
import { summary } from '../src/web/api-imageposts.js';
import { makeImagePost } from '../src/imageposts/jobs.js';
import { approveImagePost, createImagePost, getImagePost, markPosted, setIgState } from '../src/imageposts/store.js';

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

const post = (extra = {}) => ({ igPostedAt: null, igUrl: null, igState: null, fbPostedAt: null, fbUrl: null, fbState: null, ytPostedAt: null, ytUrl: null, lastError: null, ...extra });
const T = '2026-11-24T10:00:00.000Z';

test('Instagram only, live: live', () => {
  assert.deepEqual(publishStatus(post({ igPostedAt: T })), { status: 'live', live: ['instagram'], missing: [] });
});

test('Facebook only, live: live', () => {
  assert.deepEqual(publishStatus(post({ fbPostedAt: T })), { status: 'live', live: ['facebook'], missing: [] });
});

test('both live: live', () => {
  assert.deepEqual(publishStatus(post({ igPostedAt: T, fbPostedAt: T })), { status: 'live', live: ['instagram', 'facebook'], missing: [] });
});

test('Facebook live, Instagram failed (the 24 Nov case): partial, Instagram is missing', () => {
  const p = post({ fbPostedAt: T, lastError: 'Instagram carousel picture 2 failed: timeout Automatic retry is off.' });
  assert.deepEqual(publishStatus(p), { status: 'partial', live: ['facebook'], missing: ['instagram'] });
});

test('Facebook live, Instagram only half sent (pictures saved): partial', () => {
  const p = post({ fbPostedAt: T, igState: { items: ['a', 'b'] } });
  assert.deepEqual(publishStatus(p), { status: 'partial', live: ['facebook'], missing: ['instagram'] });
});

test('Instagram live, Facebook failed: partial, Facebook is missing', () => {
  const p = post({ igUrl: 'https://www.instagram.com/p/X/', lastError: 'Facebook photo upload failed: nope' });
  assert.deepEqual(publishStatus(p), { status: 'partial', live: ['instagram'], missing: ['facebook'] });
});

test('Instagram live, Facebook half sent: partial', () => {
  assert.deepEqual(publishStatus(post({ igPostedAt: T, fbState: { photoIds: ['1'] } })), { status: 'partial', live: ['instagram'], missing: ['facebook'] });
});

test('a platform that was never tried is not missing (one platform out, the other never selected)', () => {
  assert.equal(publishStatus(post({ fbPostedAt: T, lastError: 'Held: 1 source(s) changed' })).status, 'live');
  assert.equal(publishStatus(post({ fbPostedAt: T, lastError: 'Render issue: slide 3 text is too long' })).status, 'live');
});

test('YouTube is manual: live when marked, never missing, and a post only on YouTube stays live', () => {
  assert.deepEqual(publishStatus(post({ ytPostedAt: T })), { status: 'live', live: ['youtube'], missing: [] });
  assert.deepEqual(publishStatus(post({ ytPostedAt: T, lastError: 'YouTube link not saved' })), { status: 'live', live: ['youtube'], missing: [] });
});

test('nothing live and nothing tried: none; nothing live and Instagram failed: none with Instagram missing', () => {
  assert.deepEqual(publishStatus(post()), { status: 'none', live: [], missing: [] });
  assert.deepEqual(publishStatus(post({ lastError: 'Instagram could not download picture 2 in time, even after 3 tries.' })), { status: 'none', live: [], missing: ['instagram'] });
});

test('summary() carries publishStatus, publishLive and publishMissing for a post marked posted on Facebook after a failed Instagram try', async () => {
  const db = freshDb('ip-publish-status');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  const p = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  await makeImagePost({ db, secrets, settings, postId: p.id, callAi: workAi, aiReady: true });
  await approveImagePost(db, p.id);
  setIgState(db, p.id, { items: ['item1'] });
  markPosted(db, p.id, { platform: 'facebook', url: 'https://www.facebook.com/x/posts/1' });
  const s = summary(getImagePost(db, p.id));
  assert.equal(s.state, 'published');
  assert.equal(s.publishStatus, 'partial');
  assert.deepEqual(s.publishLive, ['facebook']);
  assert.deepEqual(s.publishMissing, ['instagram']);
  markPosted(db, p.id, { platform: 'instagram', url: 'https://www.instagram.com/p/X/' });
  const done = summary(getImagePost(db, p.id));
  assert.equal(done.publishStatus, 'live');
  assert.deepEqual(done.publishMissing, []);
});

test('publishAttention: saved progress that may be live, or a note asking to look, is unconfirmed; a running platform is left out', () => {
  const interrupted = post({ lastError: 'Facebook publishing was interrupted; inspect the remote post before resuming. Jobs will not replay it automatically.' });
  assert.deepEqual(publishAttention(interrupted).unconfirmed, ['facebook']);
  const already = post({ lastError: 'Instagram says this carousel is already published, but the post was not found yet. Check your Instagram profile and mark it posted.' });
  assert.deepEqual(publishAttention(already), { unconfirmed: ['instagram'], notes: { instagram: already.lastError } });
  assert.deepEqual(publishAttention(post({ igState: { items: ['a'], carouselId: 'c' } })).unconfirmed, ['instagram']);
  assert.deepEqual(publishAttention(post({ igState: { items: ['a'] } })).unconfirmed, [], 'pictures sent, nothing public yet');
  assert.deepEqual(publishAttention(post({ fbState: { photoIds: ['1'], postSent: true } })).unconfirmed, ['facebook']);
  assert.deepEqual(publishAttention(post({ fbState: { postSent: true }, fbPostedAt: T })), { unconfirmed: [], notes: {} }, 'live');
  assert.deepEqual(publishAttention(post({ igState: { carouselId: 'c' } }), ['instagram']), { unconfirmed: [], notes: {} });
});
