// W3.2 S4: the Review screen's model. Pure: the video's detail (GET /api/content/:id) in, what the screen shows out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel, currentApprovalId } from '../public/v5/features/review/review.model.js';
import { CREATOR_CHECK_IDS } from '../public/v5/features/review/check-ids.js';
import { qcView } from '../public/v2/features/videos/approve.model.js';
import { reviewCounts } from '../public/v2/features/videos/review-counts.js';
import { currentApproval } from '../public/v2/features/videos/publishing.model.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { CHECK_NAMES } from '../public/v5/strings/checks.js';
import { CHECK_CLASSES } from '../src/qc/check-classes.js';

const NOW = Date.parse('2026-12-07T04:30:00Z');
const check = (id, status, label = `Label ${id}`) => ({ id, status, label, detail: 'SERVER-DETAIL' });
const detail = (over = {}) => ({
  item: { id: 'cnt_1', title: 'A video', language: 'english', state: 'review_required', current_version_id: 'v2' },
  version: { id: 'v2', version_no: 3, package: {} },
  render: { id: 'r1', status: 'succeeded' },
  qc: { id: 'qc1', render_id: 'r1', result: 'warn', checks: [
    check('video.format', 'pass'), check('audio.loudness', 'pass'), check('captions.fit', 'warn'),
    check('creator.visuals', 'manual'), check('creator.delivery', 'manual'), check('video.duration', 'fail'), check('captions.face_clearance', 'fail'),
  ] },
  qcOverridable: ['captions.face_clearance'],
  approvals: [], posts: [],
  urls: { video: '/files/media/a.mp4', cover: '/files/media/a.jpg', fbNeedsReview: false },
  ...over,
});
const model = (over, opts) => reviewModel(detail(over), { now: NOW, tz: 'Asia/Kolkata', ...opts });

test('a video in review: the exact video, its version, counts as the old app counts them', () => {
  const m = model();
  assert.equal(m.kind, 'review');
  assert.equal(m.versionNo, 3);
  assert.equal(m.videoUrl, '/files/media/a.mp4');
  assert.equal(m.posterUrl, '/files/media/a.jpg');
  assert.deepEqual(m.counts, reviewCounts(qcView(detail())));
  assert.ok(Object.isFrozen(m));
});

test('the checks come in the order of what holds Approve: to fix, needs your OK, for you to check, warnings, passed', () => {
  const m = model();
  assert.deepEqual(m.groups.map((g) => g.key), ['fix', 'okNeeded', 'yours', 'warn', 'passed']);
  assert.deepEqual(m.groups.map((g) => g.checks.map((c) => c.id)), [
    ['video.duration'], ['captions.face_clearance'], ['creator.visuals', 'creator.delivery'], ['captions.fit'], ['video.format', 'audio.loudness']]);
  assert.equal(m.firstOpen, 'video.duration');
  assert.equal(model({ qc: { ...detail().qc, checks: [check('creator.payoff', 'manual'), check('captions.fit', 'warn')] } }).firstOpen, 'creator.payoff');
  assert.equal(model({ qc: { ...detail().qc, checks: [check('video.format', 'pass')] } }).firstOpen, null);
});

test('every check uses the app’s own words, never the server’s; an unknown check gets one fixed sentence', () => {
  const names = Object.fromEntries(model().groups.flatMap((g) => g.checks.map((c) => [c.id, c.name])));
  assert.equal(names['creator.visuals'], CHECK_NAMES['creator.visuals']);
  assert.equal(names['video.format'], CHECK_NAMES['video.format']);
  for (const id of CREATOR_CHECK_IDS) assert.ok(CHECK_NAMES[id], `${id} has no words`);
  const odd = model({ qc: { ...detail().qc, checks: [check('creator.new_thing', 'manual', 'SERVER-LABEL'), check('video.odd', 'warn', 'SERVER-LABEL')] } });
  assert.deepEqual(odd.groups.flatMap((g) => g.checks.map((c) => c.name)), [STRINGS.review.unknownCheck, STRINGS.review.unknownCheck]);
  const text = JSON.stringify(model());
  assert.ok(!text.includes('SERVER-DETAIL') && !text.includes('Label '));
});

test('every check the server knows has a name in the new app', () => {
  for (const id of Object.keys(CHECK_CLASSES)) assert.ok(typeof CHECK_NAMES[id] === 'string' && CHECK_NAMES[id].trim(), `${id} has no name`);
  assert.ok(Object.isFrozen(CHECK_NAMES));
});

test('screens to look at are his to check, not something to fix, while the page has their evidence', () => {
  const qc = { ...detail().qc, checks: [check('privacy.media', 'fail'), check('creator.visuals', 'manual'), check('video.duration', 'fail')] };
  const withScreens = model({ qc, qcAccept: { renderId: 'r1', privacy: { finding: 'f', groups: [{ key: 'a1', name: 'shot.png' }] } } });
  assert.deepEqual(withScreens.groups.map((g) => [g.key, g.checks.map((c) => c.id)]), [['fix', ['video.duration']], ['yours', ['privacy.media', 'creator.visuals']]]);
  assert.equal(withScreens.screens, 1);
  assert.equal(withScreens.firstOpen, 'video.duration');
  // With no evidence to show, it cannot be confirmed here: it stays a check to fix.
  const bare = model({ qc });
  assert.deepEqual(bare.groups.map((g) => [g.key, g.checks.map((c) => c.id)]), [['fix', ['privacy.media', 'video.duration']], ['yours', ['creator.visuals']]]);
  assert.equal(bare.screens, 0);
});

test('a video still being made, or whose making failed, says so', () => {
  assert.equal(model({ render: { id: 'r1', status: 'running' }, urls: {} }).problem, 'notMade');
  assert.equal(model({ render: { id: 'r1', status: 'queued' }, urls: {} }).problem, 'notMade');
  assert.equal(model({ render: { id: 'r1', status: 'failed' }, urls: {} }).problem, 'makeFailed');
  assert.equal(model({ render: { id: 'r1', status: 'failed' }, urls: {} }).counts, null);
});

test('empty states: no finished video, or checks not run on this video', () => {
  const none = model({ render: null, qc: null, urls: {} });
  assert.equal(none.kind, 'review');
  assert.equal(none.problem, 'noVideo');
  assert.equal(none.counts, null);
  assert.deepEqual(none.groups, []);
  assert.equal(model({ qc: null }).problem, 'noChecks');
  assert.equal(model({ qc: { ...detail().qc, render_id: 'r0' } }).problem, 'noChecks');
  assert.equal(model().problem, '');
  assert.equal(model({ urls: { video: 'https://elsewhere.example/a.mp4' } }).videoUrl, null);
});

test('the separate Facebook cut is mentioned when it waits for him', () => {
  assert.equal(model().fbCut, false);
  assert.equal(model({ urls: { ...detail().urls, fbNeedsReview: true } }).fbCut, true);
});

test('the state table for the video itself', () => {
  const item = (state) => ({ item: { ...detail().item, state } });
  assert.equal(model(item('approved')).kind, 'approved');
  for (const state of ['scheduled', 'published', 'uploading', 'failed', 'rejected', 'expired']) {
    assert.equal(model({ ...item(state), posts: [{ id: 'p', platform: 'youtube', state: 'failed', version_id: 'v2' }] }).kind, 'posts', state);
  }
  for (const state of ['rendered', 'scripted', 'something_new']) assert.equal(model(item(state)).kind, 'notReady', state);
  for (const state of ['rejected', 'cancelled', 'expired']) assert.equal(model(item(state)).kind, 'stopped', state);
});

test('where it stands: the Post screen’s words, and an earlier version’s copy says so', () => {
  const posts = [{ id: 'p1', platform: 'youtube', state: 'published', version_id: 'v1' }, { id: 'p2', platform: 'instagram', state: 'held_for_review', version_id: 'v2', approval_id: 'a1' }];
  const approvals = [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: '2026-12-06T00:00:00Z', revoked_reason: 'cover changed after approval' }];
  const m = model({ posts, approvals });
  assert.deepEqual(m.states.map((s) => [s.key, s.word, s.earlier]), [['instagram', 'Approval needed again', false], ['youtube', 'Published', true]]);
});

test('the current approval is picked by the old app’s rule', () => {
  const cases = [
    [],
    [{ id: 'a', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }],
    [{ id: 'a', version_id: 'v2', render_id: 'r0', decision: 'approved', revoked_at: null }],
    [{ id: 'a', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: '2026-12-01' }],
    [{ id: 'a', version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: null }],
  ];
  for (const approvals of cases) assert.equal(currentApprovalId(detail({ approvals })), currentApproval(detail({ approvals }))?.id ?? null);
});
