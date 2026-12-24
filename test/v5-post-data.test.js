// App v5 P1A (PR 2): the Post screen's inputs from the existing API answers (GET /api/content/:id, /api/accounts, /api/settings,
// /api/posts). Pure. The approval is the v2 rule (current version + current render, approved, not revoked); the slot is the app's
// own next-free-day rule (public/js/publish-spacing.js nextFreeSlot); no "best time" is computed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromDetail, headLine } from '../public/v5/features/post/post.data.js';
import { platformRows } from '../public/v5/features/post/post.model.js';

const TZ = 'Asia/Kolkata';
const MON_10AM = Date.parse('2026-12-07T04:30:00Z');
const PKG = { platforms: { youtube: { title: 'Gemini' }, instagram: { caption: 'Hi', hashtags: [], isAiGenerated: false } } };
const detail = (over = {}) => ({
  item: { id: 'cnt_1', title: 'Gemini ab aapka kaam khud karega', language: 'hinglish', current_version_id: 'v2', approved_version_id: 'v2', targetPlatforms: ['youtube', 'instagram'], scheduled_at: null },
  version: { id: 'v2', package: PKG },
  render: { id: 'rnd_2', duration_s: 48.2 },
  approvals: [
    { id: 'apr_old', version_id: 'v1', render_id: 'rnd_1', decision: 'approved', revoked_at: '2026-12-01' },
    { id: 'apr_2', version_id: 'v2', render_id: 'rnd_2', decision: 'approved', revoked_at: null },
  ],
  posts: [],
  urls: { video: '/files/media/r2/final.mp4', cover: '/files/media/r2/cover.png', fb: null, fbNeedsReview: false },
  ...over,
});
const SETTINGS = { publishing: { timezone: TZ, platforms: ['youtube', 'instagram', 'facebook'], postTimes: { youtube: '16:30' } } };
const ACCOUNTS = { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'not_connected' } };

test('fromDetail: title, language, the render, the current approval, the package and the media links', () => {
  const s = fromDetail({ detail: detail(), accounts: ACCOUNTS, settings: SETTINGS, posts: [], now: MON_10AM });
  assert.equal(s.id, 'cnt_1');
  assert.equal(s.title, 'Gemini ab aapka kaam khud karega');
  assert.equal(s.lang, 'hi-Latn');
  assert.equal(s.renderId, 'rnd_2');
  assert.equal(s.approvalId, 'apr_2');
  assert.equal(s.pkg, PKG);
  assert.equal(s.versionId, 'v2', 'the version the caption edit is made on (sent as expectedVersionId)');
  assert.equal(s.videoUrl, '/files/media/r2/final.mp4');
  assert.equal(s.posterUrl, '/files/media/r2/cover.png');
  assert.equal(s.tz, TZ);
  assert.ok(Object.isFrozen(s));
});

test('fromDetail: no approval when it was revoked or is for another render', () => {
  const revoked = detail({ approvals: [{ id: 'a', version_id: 'v2', render_id: 'rnd_2', decision: 'approved', revoked_at: '2026-12-07' }] });
  assert.equal(fromDetail({ detail: revoked, accounts: ACCOUNTS, settings: SETTINGS, now: MON_10AM }).approvalId, null);
  const other = detail({ approvals: [{ id: 'a', version_id: 'v2', render_id: 'rnd_9', decision: 'approved', revoked_at: null }] });
  assert.equal(fromDetail({ detail: other, accounts: ACCOUNTS, settings: SETTINGS, now: MON_10AM }).approvalId, null);
});

test('fromDetail: the rows input feeds platformRows (Facebook off: not connected; 90 s rule from the render length)', () => {
  const s = fromDetail({ detail: detail({ render: { id: 'rnd_2', duration_s: 120 } }), accounts: { ...ACCOUNTS, facebook: { status: 'connected' } }, settings: SETTINGS, now: MON_10AM });
  assert.deepEqual(s.rowsInput.media, { durationS: 120, fbReady: false, fbNeedsReview: false });
  const fb = platformRows(s.rowsInput).find((r) => r.key === 'facebook');
  assert.equal(fb.fix, 'make');
  const plain = fromDetail({ detail: detail(), accounts: ACCOUNTS, settings: SETTINGS, now: MON_10AM });
  assert.match(platformRows(plain.rowsInput).find((r) => r.key === 'facebook').reason, /not connected/);
});

test('fromDetail: a published post of any version blocks that platform; an open post of an older version does not', () => {
  const s = fromDetail({ detail: detail({ posts: [
    { platform: 'youtube', state: 'published', version_id: 'v1' },
    { platform: 'instagram', state: 'scheduled', version_id: 'v1' },
  ] }), accounts: ACCOUNTS, settings: SETTINGS, now: MON_10AM });
  const rows = platformRows(s.rowsInput);
  assert.equal(rows.find((r) => r.key === 'youtube').canPost, false);
  assert.equal(rows.find((r) => r.key === 'instagram').canPost, true);
});

test('fromDetail: the slot is the next free day at his usual time, or the time he planned', () => {
  const s = fromDetail({ detail: detail(), accounts: ACCOUNTS, settings: SETTINGS, posts: [], now: MON_10AM });
  assert.deepEqual({ date: s.slot.date, time: s.slot.time, planned: s.slot.planned }, { date: '2026-12-07', time: '16:30', planned: false });
  const busy = [{ content_id: 'cnt_other', state: 'scheduled', scheduled_at: '2026-12-07T11:00:00Z' }];
  assert.equal(fromDetail({ detail: detail(), accounts: ACCOUNTS, settings: SETTINGS, posts: busy, now: MON_10AM }).slot.date, '2026-12-08', 'a day with another video is skipped');
  const planned = detail({ item: { ...detail().item, scheduled_at: '2026-12-10T11:00:00Z' } });
  const p = fromDetail({ detail: planned, accounts: ACCOUNTS, settings: SETTINGS, posts: [], now: MON_10AM }).slot;
  assert.deepEqual({ date: p.date, time: p.time, planned: p.planned }, { date: '2026-12-10', time: '16:30', planned: true });
});

test('fromDetail: a video with no render or version still opens (nothing to post yet)', () => {
  const s = fromDetail({ detail: { item: { id: 'c', title: 'T', targetPlatforms: [] }, approvals: [], posts: [] }, accounts: null, settings: SETTINGS, now: MON_10AM });
  assert.equal(s.renderId, null);
  assert.equal(s.approvalId, null);
  assert.equal(s.pkg, null);
  assert.equal(s.versionId, null);
  assert.equal(s.videoUrl, null);
});

test('headLine: which platforms are ready and which are off, in full names', () => {
  const rows = (on, off) => [...on.map((k) => ({ key: k, canPost: true })), ...off.map((k) => ({ key: k, canPost: false }))];
  assert.equal(headLine(rows(['instagram', 'youtube'], ['facebook'])), 'Instagram and YouTube are ready. Facebook is off: see why at Where.');
  assert.equal(headLine(rows(['youtube'], [])), 'YouTube is ready.');
  assert.equal(headLine(rows([], ['instagram', 'youtube', 'facebook'])), 'No platform can take this video yet: see why below.');
});
