// UI3 D1b: which of Cancel video / Reject the Post screen offers, held to the server's own rules and to the older screen's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { videoChoices, sentNote, showsDone, jobsBusy, boxShown } from '../public/v5/features/post/decide.model.js';
import { canTransition, STATES } from '../src/content/states.js';
import { phoneBlocked } from '../src/web/phone.js';
import { videoActions } from '../public/v2/features/videos/actions.model.js';
import { detailOf } from './v5-post-decide-standin.mjs';

const post = (state, platform = 'youtube') => ({ id: `p-${platform}`, platform, state });

test('Reject and Cancel video are offered exactly in the states the server can move to rejected or cancelled', () => {
  for (const state of STATES) {
    const c = videoChoices(detailOf({ state }));
    assert.equal(c.reject, state !== 'rejected' && canTransition(state, 'rejected'), `reject in ${state}`);
    assert.equal(c.cancel, state !== 'cancelled' && canTransition(state, 'cancelled'), `cancel in ${state}`);
  }
});

test('never more than the older screen offers: nothing on a live video, no Reject without a script', () => {
  for (const state of STATES) {
    for (const posts of [[], [post('published')], [post('scheduled')]]) {
      for (const version of [true, false]) {
        const c = videoChoices(detailOf({ state, posts, version }));
        const live = state === 'published' || (['uploading', 'scheduled', 'approved', 'failed'].includes(state) && posts.some((p) => p.state === 'published'));
        const older = videoActions({ state, stage: 'ready', live, busy: false, hasScript: version }).ids;
        if (c.reject) assert.ok(older.includes('reject'), `reject in ${state}`);
        if (c.cancel) assert.ok(older.includes('cancel'), `cancel in ${state}`);
      }
    }
  }
  assert.equal(videoChoices(detailOf({ state: 'scheduled', posts: [post('published'), post('scheduled', 'instagram')] })).cancel, false);
  assert.equal(videoChoices(detailOf({ state: 'review_required', version: false })).reject, false);
});

test('a video that was rejected or cancelled says so; a missing answer offers nothing', () => {
  assert.equal(videoChoices(detailOf({ state: 'rejected' })).stopped, 'rejected');
  assert.equal(videoChoices(detailOf({ state: 'cancelled' })).stopped, 'cancelled');
  assert.equal(videoChoices(detailOf({ state: 'approved' })).stopped, '');
  for (const none of [undefined, null, {}]) {
    const c = videoChoices(none);
    assert.deepEqual([c.review, c.reject, c.cancel, c.stopped], [false, false, false, '']);
  }
});

test('the platforms that already have it, or may have it, are named in the screen order; waiting and ended posts are not', () => {
  const posts = [post('uploading', 'facebook'), post('published', 'instagram'), post('scheduled', 'youtube'), post('cancelled', 'youtube')];
  const c = videoChoices(detailOf({ state: 'cancelled', posts }));
  assert.deepEqual([...c.sentTo], ['instagram', 'facebook']);
  assert.match(sentNote(c.sentTo), /Instagram and Facebook/);
  assert.match(sentNote(c.sentTo), /cannot take it back/);
  assert.equal(sentNote([]), '');
});

test('a change is reported only when the new reading shows it', () => {
  assert.equal(showsDone('reject', detailOf({ state: 'rejected' })), true);
  assert.equal(showsDone('reject', detailOf({ state: 'review_required' })), false);
  assert.equal(showsDone('cancel', detailOf({ state: 'cancelled' })), true);
  assert.equal(showsDone('cancel', detailOf({ state: 'approved' })), false);
  const ok = { id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null };
  assert.equal(showsDone('approve', detailOf({ state: 'approved', approvals: [ok] })), true);
  assert.equal(showsDone('approve', detailOf({ state: 'review_required', approvals: [] })), false);
  assert.equal(showsDone('approve', detailOf({ state: 'approved', approvals: [{ ...ok, revoked_at: '2026-12-01T00:00:00Z' }] })), false);
});

test('the paired phone is refused none of the three routes, so no button is limited on the phone', () => {
  for (const what of ['approve', 'reject', 'cancel']) assert.equal(phoneBlocked('POST', `/api/content/vid-9/${what}`), false, what);
});

test('the app is at work on the video while a job of it is queued, running or paused; other videos and ended jobs do not count', () => {
  const job = (status, contentId = 'vid-9') => ({ id: 'j', type: 'content.render', status, payload: { contentId } });
  for (const status of ['queued', 'running', 'paused']) assert.equal(jobsBusy([job(status)], 'vid-9'), true, status);
  for (const status of ['succeeded', 'failed', 'cancelled']) assert.equal(jobsBusy([job(status)], 'vid-9'), false, status);
  assert.equal(jobsBusy([job('running', 'other')], 'vid-9'), false);
  assert.equal(jobsBusy([{ id: 'j', status: 'running', payload_json: '{"contentId":"vid-9"}' }], 'vid-9'), true);
  assert.equal(jobsBusy([{ id: 'j', status: 'running', payload_json: 'not json' }, { id: 'k', status: 'queued' }], 'vid-9'), false);
});

test('the phone may read the job list, so it decides Reject the same way', () => assert.equal(phoneBlocked('GET', '/api/jobs'), false));

test('the Approve box is there only with checks for this file and a video to watch', () => {
  assert.equal(boxShown({ problem: '', videoUrl: '/files/a.mp4' }), true);
  assert.equal(boxShown({ problem: 'noChecks', videoUrl: '/files/a.mp4' }), false);
  assert.equal(boxShown({ problem: '', videoUrl: null }), false);
  assert.equal(boxShown(null), false);
});

test('approved is reported only when the reading says approved: an OK row alone is not enough', () => {
  const ok = { id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null };
  for (const state of ['review_required', 'rejected', 'cancelled', 'scripted']) assert.equal(showsDone('approve', detailOf({ state, approvals: [ok] })), false, state);
});
