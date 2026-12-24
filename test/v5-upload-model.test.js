// UI3 build order item 2 (upload): the extra buttons of a post (cancel, check the platform, I posted it myself on a failed post), the
// "I posted it myself" offer for an approved video with no post yet, and the Trial Reel / cover request rules. Pure models only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { postStates } from '../public/v5/features/post/states.model.js';
import { findAction, manualOffers } from '../public/v5/features/post/after-post.model.js';
import { mainAction } from '../public/v5/features/post/post.model.js';
import { TZ, NOW } from './v5-after-post-standin.mjs';

const post = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'published', version_id: 'v2', approval_id: 'a1', scheduled_at: '2026-12-10T11:00:00Z', ...over });
const OK = Object.freeze({ id: 'a1', revoked_at: null, revoked_reason: null });
const revoked = { id: 'a1', revoked_at: '2026-12-07T00:00:00Z', revoked_reason: 'cover changed after approval' };
const one = (row, over = {}) => postStates({ posts: [row], approvals: [OK], versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW, ...over })[0];
const more = (row, over) => one(row, over).act.more.map((a) => a.kind);

test('a failed post can be cancelled, checked on the platform, or marked as posted by hand', () => {
  assert.deepEqual(more(post({ state: 'failed' })), ['postedMyself', 'checkPlatform', 'cancelPost']);
  assert.deepEqual(more(post({ state: 'failed', mode: 'manual' })), ['postedMyself', 'cancelPost'], 'a manual post has nothing to check');
});

test('a waiting, missed or held post can be cancelled, and only while the video has an approval', () => {
  assert.deepEqual(more(post({ state: 'scheduled' })), ['cancelPost'], 'a normal waiting post: no hand-posted link, the app will post it');
  assert.deepEqual(more(post({ state: 'missed' })), ['postedMyself', 'cancelPost']);
  assert.deepEqual(more(post({ state: 'scheduled' }), { paused: true }), ['postedMyself', 'cancelPost']);
  assert.deepEqual(more(post({ state: 'scheduled' }), { exportOnly: true }), ['postedMyself', 'cancelPost']);
  const approvedAgain = { approvals: [revoked, { id: 'a2', revoked_at: null }], currentApprovalId: 'a2' };
  assert.deepEqual(more(post({ state: 'held_for_review' }), approvedAgain), ['cancelPost']);
  // no approval at all: cancelling the last waiting post would set the video to approved without one
  assert.deepEqual(more(post({ state: 'scheduled' }), { approvals: [revoked], currentApprovalId: null }), []);
  assert.deepEqual(more(post({ state: 'held_for_review' }), { approvals: [revoked], currentApprovalId: null }), []);
});

test('the stuck post keeps its one Cancel button and does not get a second one', () => {
  const e = one(post({ state: 'scheduled' }), { approvals: [revoked], currentApprovalId: 'a2' });
  assert.equal(e.act.primary.kind, 'cancelPost');
  assert.deepEqual(e.act.more, []);
});

test('Check the platform: a failed post, and a post he must look at while the app is not checking it', () => {
  assert.deepEqual(more(post({ state: 'needs_reconciliation', needsManualCheck: true })), ['checkPlatform']);
  assert.deepEqual(more(post({ state: 'needs_reconciliation', needsManualCheck: true, retryBlocked: true })), ['checkPlatform']);
  assert.deepEqual(more(post({ state: 'needs_reconciliation', needsManualCheck: true, checking: true })), []);
  assert.deepEqual(more(post({ state: 'needs_reconciliation' })), []);
});

test('posts that are over, running or live get no extra button', () => {
  for (const state of ['published', 'uploading', 'processing_remote', 'uploaded_private', 'cancelled', 'pending', 'something_new']) assert.deepEqual(more(post({ state })), [], state);
});

test('a failed post with no approval to post with gets no extra button', () => {
  assert.deepEqual(more(post({ state: 'failed' }), { approvals: [revoked], currentApprovalId: null, itemState: 'review_required' }), []);
});

test('findAction finds a button in the extra list too', () => {
  const entries = [{ ...one(post({ state: 'failed' })) }];
  assert.equal(findAction(entries, 'cancelPost', 'youtube').postId, 'p1');
  assert.equal(findAction(entries, 'checkPlatform', 'youtube').kind, 'checkPlatform');
  assert.equal(findAction(entries, 'checkPlatform', 'instagram'), null);
});

test('I posted it myself before any post: each target platform without a post of its own, on an approved video with a render', () => {
  const base = { itemState: 'approved', approvalId: 'a1', renderId: 'r1', targets: ['youtube', 'instagram', 'facebook'], entries: [] };
  assert.deepEqual(manualOffers(base).map((a) => [a.kind, a.key, a.postId]), [['postedMyself', 'instagram', null], ['postedMyself', 'youtube', null], ['postedMyself', 'facebook', null]]);
  assert.deepEqual(manualOffers({ ...base, targets: ['youtube'] }).map((a) => a.key), ['youtube']);
  const failedYt = [one(post({ state: 'failed' }))];
  assert.deepEqual(manualOffers({ ...base, entries: failedYt }).map((a) => a.key), ['instagram', 'facebook'], 'a platform with a post row uses that row\'s own buttons');
  const cancelledYt = [one(post({ state: 'cancelled' }))];
  assert.ok(manualOffers({ ...base, entries: cancelledYt }).some((a) => a.key === 'youtube'), 'a cancelled post does not block a hand-posted link');
  for (const bad of [{ approvalId: null }, { renderId: null }, { itemState: 'review_required' }, { itemState: 'uploading' }, { itemState: 'cancelled' }, { targets: [] }, { targets: ['tiktok'] }]) {
    assert.deepEqual(manualOffers({ ...base, ...bad }), [], JSON.stringify(bad));
  }
  assert.deepEqual(manualOffers({ ...base, targets: ['instagram'] }).map((a) => a.key), ['instagram', 'facebook'], 'Facebook follows Instagram, as the platform rows do');
  assert.deepEqual(manualOffers({ ...base, targets: ['youtube'] }).map((a) => a.key), ['youtube']);
  assert.ok(Object.isFrozen(manualOffers(base)));
  assert.ok(manualOffers(base).every(Object.isFrozen));
});

const rows = [{ key: 'instagram', on: true, canPost: true }, { key: 'youtube', on: true, canPost: true }];
const go = (extra = {}) => mainAction({ rows, choice: 'now', tz: TZ, now: NOW, approvalId: 'a1', ...extra });

test('a Trial Reel choice goes into the publish request only when Instagram is on', () => {
  assert.equal(go().body.instagramTrial, undefined, 'no choice: a normal Reel');
  assert.equal(go({ trial: 'MANUAL' }).body.instagramTrial, 'MANUAL');
  assert.equal(go({ trial: 'SS_PERFORMANCE' }).body.instagramTrial, 'SS_PERFORMANCE');
  assert.equal(go({ trial: null }).body.instagramTrial, undefined);
  const igOff = [{ key: 'instagram', on: false, canPost: true }, { key: 'youtube', on: true, canPost: true }];
  assert.equal(go({ rows: igOff, trial: 'MANUAL' }).body.instagramTrial, undefined, 'a choice that is out of sight is never sent');
});

test('two platforms by hand: after the first link the video is published and the others are still offered, until each has its link', () => {
  const base = { approvalId: 'a1', renderId: 'r1', targets: ['instagram', 'youtube'] };
  const keys = (itemState, entries) => manualOffers({ ...base, itemState, entries }).map((a) => a.key);
  assert.deepEqual(keys('approved', []), ['instagram', 'youtube', 'facebook']);
  const yt = [one(post({ state: 'published' }))];
  assert.deepEqual(keys('published', yt), ['instagram', 'facebook'], 'YouTube has its link; the others stay open');
  const ig = [one(post({ id: 'p2', platform: 'instagram', state: 'published' }))];
  assert.deepEqual(keys('published', [...ig, ...yt]), ['facebook']);
  assert.deepEqual(keys('published', [...ig, ...yt, one(post({ id: 'p3', platform: 'facebook', state: 'published' }))]), []);
  assert.deepEqual(keys('scheduled', yt), ['instagram', 'facebook']);
});

test('the screen\'s data: after one hand-posted link the other platforms still have the link buttons and Export', async () => {
  const { fromDetail } = await import('../public/v5/features/post/post.data.js');
  const detail = { item: { id: 'c1', state: 'published', targetPlatforms: ['youtube', 'instagram'] }, version: { id: 'v2' }, render: { id: 'r1' },
    approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }],
    posts: [{ id: 'p1', platform: 'youtube', state: 'published', mode: 'manual', version_id: 'v2', approval_id: 'a1' }] };
  const data = fromDetail({ detail, settings: { publishing: { timezone: TZ } }, now: NOW });
  assert.deepEqual(data.manual.map((a) => a.key), ['instagram', 'facebook']);
  assert.equal(data.canExport, true);
  const all = fromDetail({ detail: { ...detail, posts: [...detail.posts, { id: 'p2', platform: 'instagram', state: 'published', version_id: 'v2', approval_id: 'a1' }, { id: 'p3', platform: 'facebook', state: 'published', version_id: 'v2', approval_id: 'a1' }] }, settings: { publishing: { timezone: TZ } }, now: NOW });
  assert.deepEqual(all.manual, []);
  assert.equal(all.canExport, false);
});

test('the sentence beside the main button and the done line say Trial Reel when one was chosen', async () => {
  const { doneText } = await import('../public/v5/features/post/post.model.js');
  const { goLine } = await import('../public/v5/features/post/plan.model.js');
  const line = (rows, trial = null) => goLine({ rows, choice: 'now', trial });
  const both = [{ key: 'instagram', on: true, canPost: true }, { key: 'youtube', on: true, canPost: true }];
  assert.equal(line(both, 'MANUAL'), 'Goes to Instagram (as a Trial Reel) and YouTube now.');
  assert.doesNotMatch(line(both), /Trial/);
  const igOff = [{ key: 'instagram', on: false, canPost: true }, { key: 'youtube', on: true, canPost: true }];
  assert.doesNotMatch(line(igOff, 'MANUAL'), /Trial/);
  assert.match(doneText({ platforms: ['instagram', 'youtube'], mode: 'now', trial: 'SS_PERFORMANCE' }), /Instagram Trial Reel/);
  assert.doesNotMatch(doneText({ platforms: ['instagram', 'youtube'], mode: 'now' }), /Trial/);
});

const HINT_SEND = 'Reconciliation: no matching Reel exists on the account. Nothing was sent now. Press Try again if you want to send it.';
const HINT_GO = 'The Reel is on Facebook but not published yet. Nothing was sent now. Press Try again if you want it to go on.';

test('what a look found is shown on the post: plain words, when it was looked, only on a post that waits for him', async () => {
  const { lookedOf } = await import('../public/v5/features/post/after-post.model.js');
  const at = (state, hint, updated = '2026-12-07T04:00:00Z') => post({ state, recovery_hint: hint, updated_at: updated });
  const failed = lookedOf(at('failed', HINT_SEND), { tz: TZ, now: NOW });
  assert.match(failed.text, /The video is not there\. Nothing was sent\. Press Try again to send it\./);
  assert.equal(failed.when, 'Looked Today 9:30 am');
  assert.match(lookedOf(at('needs_reconciliation', HINT_GO), { tz: TZ, now: NOW }).text, /Part of the upload is already there\. Nothing was sent\. Press Try again to continue it\./);
  assert.doesNotMatch(JSON.stringify(failed), /Reconciliation|Facebook could not/, 'the server\'s own words are not shown');
  for (const state of ['published', 'scheduled', 'missed', 'cancelled', 'uploading']) assert.equal(lookedOf(at(state, HINT_SEND), { tz: TZ, now: NOW }), null, state);
  assert.equal(lookedOf(at('failed', 'Something else went wrong.'), { tz: TZ, now: NOW }), null);
  assert.equal(lookedOf(at('failed', null), { tz: TZ, now: NOW }), null);
  assert.equal(lookedOf(at('failed', HINT_SEND, 'not a date'), { tz: TZ, now: NOW }).when, 'Looked');
  const entry = one(at('failed', HINT_SEND));
  assert.match(entry.looked.text, /Press Try again to send it/);
});
