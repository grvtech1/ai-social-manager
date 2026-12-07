// A video post in the manual check (needsManualCheck) on the new pages: it needs him, it is never shown as simply
// uploading, scheduled, ready or failed, and the video page offers both ways out. Pure logic, no browser.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-manual-check.test.js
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
const calendar = await import('../public/v2/features/calendar/calendar.model.js');
const { failedUploads } = await import('../public/v2/features/stats/stats.api.js');
const { uploadLines } = await import('../public/v2/ui/pp-job-status.js');

const NOW = Date.parse('2026-11-06T12:00:00Z');
const TZ = 'Asia/Kolkata';
const HINT = 'Open Instagram and look. If the Reel is there, paste its link.';
const AT = '2026-11-06T09:00:00.000Z';

const post = (extra = {}) => ({
  id: 'p1', content_id: 'c1', platform: 'instagram', state: 'needs_reconciliation', needsManualCheck: true, checking: false,
  recovery_hint: HINT, version_id: 'v1', approval_id: 'a1', scheduled_at: AT, updated_at: AT, ...extra,
});
const item = (state = 'uploading') => ({ id: 'c1', title: 'Agents', state, updated_at: AT, current_version_id: 'v1', approvalId: 'a1', target_platforms_json: '["youtube","instagram"]' });
const video = (state = 'uploading', posts = [post()]) => core.toVideo(item(state), { posts });
const detail = (state = 'uploading', posts = [post()]) => ({
  item: { ...item(state), targetPlatforms: ['youtube', 'instagram'], approved_version_id: 'v1', language: 'en' },
  version: { id: 'v1', version_no: 1, package: { scenes: [] } }, render: { id: 'r1', duration_s: 30 }, qc: null,
  approvals: [{ id: 'a1', version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: null }], posts, urls: {}, next: { text: '' },
});
// Every state the video can be left in around such a post: during a publish, before one, and after another platform.
const STATES = ['uploading', 'scheduled', 'approved', 'failed', 'published', 'review_required'];

test('the post needs him whatever state the video is in', () => {
  for (const state of STATES) {
    const v = video(state);
    const over = core.overlay(v);
    assert.equal(over?.kind, 'fix', state);
    assert.deepEqual([over.failures[0].fix, over.failures[0].oneTap, over.failures[0].platform], ['check', true, 'instagram'], state);
    assert.deepEqual(core.needsYou([v]).map((x) => x.id), ['c1'], state);
  }
});

test('the manual check comes before another platform\'s failed upload', () => {
  const v = video('failed', [post({ id: 'p2', platform: 'youtube', state: 'failed', needsManualCheck: false, last_error: 'broke' }), post()]);
  assert.equal(core.overlay(v).failures[0].fix, 'check');
});

test('a list row says it needs his check: never "uploading", "goes out" or "failed"', () => {
  for (const state of STATES) {
    const v = video(state);
    assert.equal(api.rowDate(v, { now: NOW, tz: TZ }), 'Instagram needs your check', state);
    assert.deepEqual({ ...api.rowMeta(v, { now: NOW, tz: TZ }) }, { stage: 'fix', text: 'Instagram needs your check' }, state);
  }
});

test('the video page shows the saved words and both ways out', () => {
  for (const state of STATES) {
    const status = api.statusModel(detail(state), video(state), { now: NOW, tz: TZ });
    assert.equal(status.line, 'Instagram needs your check.', state);
    assert.equal(status.sub, HINT, state);
    assert.deepEqual(status.primary, { label: 'I posted it myself…', action: 'manual-check-link', platform: 'instagram' }, state);
    assert.deepEqual(status.secondary, { label: 'Retry…', action: 'manual-check-retry', postId: 'p1', platform: 'instagram' }, state);
    const markup = String(detailView.statusHtml({ ...api.buildDetailModel(detail(state), video(state), { now: NOW, tz: TZ }) }));
    assert.ok(markup.includes(HINT), state);
    assert.match(markup, /data-action="manual-check-link"/, state);
    assert.match(markup, /data-action="manual-check-retry"/, state);
  }
});

test('while a job checks it, Retry is not offered and the page says why; the link can still be pasted', () => {
  const posts = [post({ checking: true })];
  const status = api.statusModel(detail('uploading', posts), video('uploading', posts), { now: NOW, tz: TZ });
  assert.equal(status.secondary, null);
  assert.equal(status.primary.action, 'manual-check-link');
  assert.equal(status.sub, `${HINT} The app is checking right now. Retry opens when that ends.`);
});

test('a post being checked by itself (no manual check) offers neither', () => {
  const posts = [post({ needsManualCheck: false })];
  const status = api.statusModel(detail('uploading', posts), video('uploading', posts), { now: NOW, tz: TZ });
  assert.equal(status.secondary ?? null, null);
  assert.equal(status.primary, null);
});

test('the Publishing tab says it needs his check and shows the saved words', () => {
  const d = detail();
  const rows = destinationsFor(d, video(), 'publishing', { tz: TZ, enabledPlatforms: ['youtube', 'instagram'] });
  const ig = rows.find((r) => r.platform === 'instagram');
  assert.deepEqual([ig.key, ig.status, ig.note, ig.locked], ['check', 'Needs your check', HINT, 'Needs your check']);
  const plain = destinationsFor(detail('uploading', [post({ needsManualCheck: false })]), video(), 'publishing', { tz: TZ }).find((r) => r.platform === 'instagram');
  assert.deepEqual([plain.key, plain.note], ['reconcile', '']);
});

test('"I posted it myself" is a visible tool while the video is uploading, on the laptop and on the phone', () => {
  for (const laptop of [true, false]) {
    const actions = videoActions(actionInput(detail(), video(), { laptop }));
    assert.ok(actions.ids.includes('manual'));
    assert.equal(actions.locked.includes('manual'), false);
  }
  const plain = [post({ needsManualCheck: false })];
  assert.equal(videoActions(actionInput(detail('uploading', plain), video('uploading', plain))).ids.includes('manual'), false);
});

test('a post in the manual check can be recorded even when the approval is gone; another video cannot', () => {
  const gone = (d) => ({ ...d, item: { ...d.item, approved_version_id: null } });
  assert.equal(videoActions(actionInput(gone(detail('rejected')), video('rejected'))).ids.includes('manual'), true);
  const plain = [post({ state: 'failed', needsManualCheck: false })];
  assert.equal(videoActions(actionInput(gone(detail('rejected', plain)), video('rejected', plain))).ids.includes('manual'), false);
});

test('Today does not call it a failed upload and does not offer the video to publish', () => {
  const v = video('approved');
  assert.deepEqual(core.problems({ alerts: [] }, { videos: [v] }).filter((r) => r.id === 'uploads'), []);
  assert.equal(core.nextAction({ videos: [v] }).kind, 'none');
  const other = core.toVideo({ ...item('approved'), id: 'c2' }, { posts: [] });
  assert.equal(core.nextAction({ videos: [v, other] }).video.id, 'c2');
});

test('the line after Publish says it needs his check, and stops following', () => {
  const lines = uploadLines([post()], ['p1']);
  assert.deepEqual([lines.text, lines.final], ['Instagram needs your check.', true]);
});

test('the Calendar shows it on its day as a fix, with the reason', () => {
  const week = calendar.buildWeek({ videos: [video()], now: NOW, tz: TZ, weekStart: '2026-11-02' });
  const found = week.days.flatMap((d) => d.items).filter((i) => i.videoId === 'c1');
  assert.deepEqual(found.map((i) => [i.kind, i.date, i.why]), [['fix', '2026-11-06', 'Instagram needs your check.']]);
});

test('Stats does not count it as a failed upload', () => {
  assert.deepEqual(failedUploads([video()]), []);
});
