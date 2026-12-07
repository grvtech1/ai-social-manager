// The new pages when a post waits for his check after he approved the video again: a waiting post of an earlier version
// still shows, and "Not on my account" takes the place of a Retry that would be refused. Pure logic, no browser.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-manual-check-reapproval.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const core = await import('../public/v2/shared/status-model.js');
const api = await import('../public/v2/features/videos/videos.api.js');
const { destinationsFor } = await import('../public/v2/features/videos/publishing.model.js');
const { actionInput, videoActions } = await import('../public/v2/features/videos/actions.model.js');
const detailView = await import('../public/v2/features/videos/detail.view.js');

const NOW = Date.parse('2026-11-26T12:00:00Z');
const TZ = 'Asia/Kolkata';
const HINT = 'This post was made with an earlier approval. Press "Not on my account".';
const AT = '2026-11-26T09:00:00.000Z';
const LATER = '2026-11-26T10:00:00.000Z';

// The waiting post was made from version 1; the video is on version 2, approved with a2.
const post = (extra = {}) => ({
  id: 'p1', content_id: 'c1', platform: 'instagram', state: 'needs_reconciliation', needsManualCheck: true, checking: false, retryBlocked: true,
  recovery_hint: HINT, version_id: 'v1', approval_id: 'a1', scheduled_at: AT, updated_at: AT, ...extra,
});
const item = (state) => ({ id: 'c1', title: 'Agents', state, updated_at: AT, current_version_id: 'v2', approvalId: 'a2', target_platforms_json: '["youtube","instagram"]' });
const video = (state = 'approved', posts = [post()]) => core.toVideo(item(state), { posts });
const detail = (state = 'approved', posts = [post()]) => ({
  item: { ...item(state), targetPlatforms: ['youtube', 'instagram'], approved_version_id: 'v2', language: 'en' },
  version: { id: 'v2', version_no: 2, package: { scenes: [] } }, render: { id: 'r2', duration_s: 30 }, qc: null,
  approvals: [{ id: 'a2', version_id: 'v2', render_id: 'r2', decision: 'approved', revoked_at: null }], posts, urls: {}, next: { text: '' },
});
const STATES = ['uploading', 'scheduled', 'approved', 'failed', 'published', 'review_required', 'scripted'];

test('a waiting post of an earlier version needs him whatever state the video is in', () => {
  for (const state of STATES) {
    const v = video(state);
    const over = core.overlay(v);
    assert.equal(over?.kind, 'fix', state);
    assert.deepEqual([over.failures[0].fix, over.failures[0].platform], ['check', 'instagram'], state);
    assert.equal(api.rowDate(v, { now: NOW, tz: TZ }), 'Instagram needs your check', state);
  }
});

test('an earlier version\'s post that does not wait for him still does not count', () => {
  const v = video('approved', [post({ state: 'published', needsManualCheck: false, retryBlocked: false })]);
  assert.deepEqual([...v.posts], []);
});

test('the waiting post is shown even beside a newer post of this version on the same platform', () => {
  const failed = post({ id: 'p2', state: 'failed', needsManualCheck: false, retryBlocked: false, version_id: 'v2', approval_id: 'a2', updated_at: LATER, last_error: 'broke' });
  for (const posts of [[failed, post()], [post(), failed]]) {
    const v = video('approved', posts);
    assert.deepEqual(v.posts.map((p) => p.id).sort(), ['p1', 'p2']);
    assert.equal(api.statusModel(detail('approved', posts), v, { now: NOW, tz: TZ }).primary.action, 'manual-check-link');
  }
});

test('the video page offers the link and "Not on my account", never a Retry that would be refused', () => {
  for (const state of STATES) {
    const status = api.statusModel(detail(state), video(state), { now: NOW, tz: TZ });
    assert.equal(status.line, 'Instagram needs your check.', state);
    assert.equal(status.sub, HINT, state);
    assert.deepEqual(status.primary, { label: 'I posted it myself…', action: 'manual-check-link', platform: 'instagram' }, state);
    assert.deepEqual(status.secondary, { label: 'Not on my account…', action: 'manual-check-close', postId: 'p1', platform: 'instagram' }, state);
    const markup = String(detailView.statusHtml(api.buildDetailModel(detail(state), video(state), { now: NOW, tz: TZ })));
    assert.match(markup, /data-action="manual-check-close"/, state);
    assert.doesNotMatch(markup, /manual-check-retry/, state);
  }
});

test('the same version approved again also gets "Not on my account"', () => {
  const same = [post({ version_id: 'v2' })];
  assert.equal(api.statusModel(detail('approved', same), video('approved', same), { now: NOW, tz: TZ }).secondary.action, 'manual-check-close');
});

test('while a job checks it there is no second button, and the sentence names the one that will open', () => {
  const busy = [post({ checking: true })];
  const status = api.statusModel(detail('approved', busy), video('approved', busy), { now: NOW, tz: TZ });
  assert.equal(status.secondary, null);
  assert.match(status.sub, /"Not on my account" opens when that ends\./);
  assert.doesNotMatch(status.sub, /Retry/);
});

test('the Publishing tab shows it as an earlier version that needs his check', () => {
  const d = detail('approved');
  const instagram = destinationsFor(d, video(), 'ready', { tz: TZ, enabledPlatforms: ['instagram'] }).find((x) => x.platform === 'instagram');
  assert.deepEqual([instagram.key, instagram.earlier, instagram.note], ['check', true, HINT]);
});

test('"I posted it myself" is a visible tool for it while the video is back in review', () => {
  const actions = videoActions(actionInput(detail('review_required'), video('review_required')));
  assert.ok(actions.ids.includes('manual'));
});

test('once the post is closed the video offers Publish again', () => {
  const closed = [post({ state: 'cancelled', needsManualCheck: false, retryBlocked: false, recovery_hint: null, last_error: 'closed' })];
  const status = api.statusModel(detail('approved', closed), video('approved', closed), { now: NOW, tz: TZ });
  assert.equal(status.primary.action, 'publish');
});

test('once closed on a video that is live elsewhere, the platform is offered under "Publish remaining platforms"', () => {
  const posts = [
    post({ state: 'cancelled', needsManualCheck: false, retryBlocked: false, recovery_hint: null, version_id: 'v2' }),
    post({ id: 'p3', platform: 'youtube', state: 'published', needsManualCheck: false, retryBlocked: false, version_id: 'v2', approval_id: 'a2', published_at: LATER }),
  ];
  const model = api.buildDetailModel(detail('published', posts), video('published', posts), { now: NOW, tz: TZ, enabledPlatforms: ['youtube', 'instagram'] });
  assert.deepEqual([...model.remainingPlatforms], ['instagram']);
});

test('a post held because another one is on the platform: the status box says so and opens the publishing tools', () => {
  const held = [post({
    id: 'p2', state: 'failed', needsManualCheck: false, retryBlocked: false, version_id: 'v2', approval_id: 'a2',
    last_error: 'Instagram: another post of this video is already there, so nothing was sent.', recovery_hint: 'Press Cancel on this post.',
  })];
  const status = api.statusModel(detail('approved', held), video('approved', held), { now: NOW, tz: TZ });
  assert.equal(status.line, 'Needs a fix: Nothing was sent: another post of this video is on this platform, or may be.');
  assert.equal(status.sub, 'There, press Cancel on this post if the video is already on the platform, or Retry if it is not.');
  assert.deepEqual(status.primary, { label: 'Open publishing tools', href: '#/settings/accounts?tab=tools' });
  assert.match(String(detailView.statusHtml(api.buildDetailModel(detail('approved', held), video('approved', held), { now: NOW, tz: TZ }))), /href="#\/settings\/accounts\?tab=tools"/);
});
