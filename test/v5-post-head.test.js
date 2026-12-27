// The head of the Post screen says the state: what has to happen first, when it goes out, where it is posted, what failed. Also which
// platforms the Where sheet offers, and what a live post's row shows from what the app already holds. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { postHead, chooseRows, offLines, endedOk } from '../public/v5/features/post/head.model.js';
import { liveFacts, liveIds } from '../public/v5/features/post/live.model.js';
import { headView } from '../public/v5/features/post/post.view.js';
import { statesView } from '../public/v5/features/post/states.view.js';
import { panelView } from '../public/v5/features/post/decide.view.js';
import { planRows } from '../public/v5/features/post/plan.model.js';
import { planRowView } from '../public/v5/features/post/plan.view.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-12-06T04:30:00Z'); // Sunday 10:00 am there
const WHEN = '2026-12-08T13:00:00Z'; // Tuesday 6:30 pm
const row = (key, over = {}) => ({ key, canPost: true, on: true, reason: '', fix: null, ...over });
const ROWS = ['instagram', 'youtube', 'facebook'].map((k) => row(k));
const review = { item: { state: 'review_required' }, approvals: [], posts: [] };
const entry = (key, state, over = {}) => ({ key, postId: `p-${key}`, state, say: '', again: false, ...over });
const posts = (...keys) => keys.map((k) => ({ id: `p-${k}`, scheduled_at: WHEN }));
const head = (over) => postHead({ rows: ROWS, detail: review, approvalId: 'a1', contentId: 'v1', tz: TZ, now: NOW, ...over });
const taken = (keys) => ROWS.map((r) => (keys.includes(r.key) ? row(r.key, { canPost: false, on: false, reason: 'Already there.' }) : r));

test('never approved: check this video first, one reason, one button to Check', () => {
  const h = head({ approvalId: null });
  assert.equal(h.title, 'Check this video first');
  assert.equal(h.line, 'Posting starts after you approve it on Check.');
  assert.deepEqual(h.open, { href: '#/review/v1', label: 'Open Check' });
});

test('not made yet: the reason says what has to happen first', () => {
  const h = head({ approvalId: null, detail: { item: { state: 'scripted' }, approvals: [] } });
  assert.equal(h.line, 'The video has to be made and checked first. Then it can be approved.');
});

test('approved and ready keeps the head of today', () => {
  assert.equal(head({}), null);
});

test('scheduled for one time: when, then where', () => {
  const h = head({ states: [entry('instagram', 'scheduled'), entry('youtube', 'scheduled')], posts: posts('instagram', 'youtube'), rows: taken(['instagram', 'youtube', 'facebook']) });
  assert.equal(h.title, 'Goes out Tue 6:30 pm');
  assert.equal(h.line, 'On Instagram and YouTube.');
  assert.equal(h.open, null);
});

test('posted everywhere', () => {
  const h = head({ states: ['instagram', 'youtube', 'facebook'].map((k) => entry(k, 'published')), rows: taken(['instagram', 'youtube', 'facebook']) });
  assert.equal(h.title, 'Posted on Instagram, YouTube and Facebook');
  assert.equal(h.line, '');
});

test('mixed: what is out, then what is coming, and what can still be sent', () => {
  const h = head({ states: [entry('youtube', 'published'), entry('instagram', 'scheduled')], posts: posts('instagram'), rows: taken(['instagram', 'youtube']) });
  assert.equal(h.title, 'Posted on YouTube. Instagram goes out Tue 6:30 pm.');
  assert.equal(h.line, 'Facebook can still be posted.');
});

test('a failed post is named first', () => {
  const h = head({ states: [entry('instagram', 'published'), entry('youtube', 'failed', { again: true })], rows: taken(['instagram', 'facebook']) });
  assert.equal(h.title, 'YouTube did not post. Posted on Instagram.');
});

test('a queued post that cannot go is never said to go out', () => {
  const h = head({ states: [entry('youtube', 'scheduled', { say: 'paused' })], posts: posts('youtube'), rows: taken(['instagram', 'youtube', 'facebook']) });
  assert.equal(h.title, 'YouTube waits: publishing is paused');
});

test('an OK that ended says what ended it; Check is offered only while there is no box below', () => {
  const ended = (reason, state = 'review_required') => head({ approvalId: null, detail: { item: { state }, approvals: [{ decision: 'approved', revoked_at: 'x', revoked_reason: reason }] } });
  assert.equal(ended('superseded by v4').title, 'Approve this video again');
  assert.equal(ended('superseded by v4').line, 'The video was changed after your approval.');
  assert.equal(ended('superseded by v4').open, null);
  assert.equal(ended('cover changed after approval').line, 'The cover changed after your approval.');
  assert.match(ended('superseded by v4', 'scripted').line, /changed after your approval\. The video has to be made and checked first/);
  assert.equal(ended('superseded by v4', 'scripted').open.label, 'Open Check');
  assert.equal(endedOk({ approvals: [] }), '');
  assert.equal(endedOk({ approvals: [{ decision: 'approved', revoked_at: 'x' }] }, 'a2'), '', 'a newer OK is in place');
});

test('approved, but no platform can take it: the head says so and opens Settings', () => {
  const rows = ['instagram', 'youtube', 'facebook'].map((k) => row(k, { canPost: false, on: false, reason: k === 'facebook' ? 'Facebook is not connected. Connect your Page in Settings, under Accounts.' : 'x' }));
  const h = head({ rows });
  assert.equal(h.title, 'No platform can take this video yet');
  assert.deepEqual(h.open, { href: '#/settings/accounts', label: 'Open Settings' });
});

test('the Where sheet offers only what can be chosen; the others are one short list in the head, a posted one is not in it', () => {
  const rows = [row('instagram', { canPost: false, reason: 'Already posted on Instagram.' }), row('youtube'),
    row('facebook', { canPost: false, reason: 'Facebook is not connected. Connect your Page in Settings, under Accounts.' })];
  const states = [entry('instagram', 'published')];
  assert.deepEqual(chooseRows(rows, states).map((r) => r.key), ['youtube']);
  assert.deepEqual(offLines(rows, states), ['Facebook is not connected. Connect your Page in Settings, under Accounts.']);
  const out = String(headView({ line: 'x', action: {}, off: offLines(rows, states) }));
  assert.match(out, /<ul class="p-off"><li>Facebook is not connected\..*<a class="tlink" href="#\/settings\/accounts/s);
  const failed = [entry('facebook', 'failed', { again: true })];
  assert.deepEqual(chooseRows(rows, failed).map((r) => r.key), ['youtube', 'facebook'], 'a post to send again keeps its row: its line points there');
});

test('platforms with no account are named together once; a switched off one is named beside its reason', () => {
  const no = (key, reason) => row(key, { canPost: false, reason });
  const rows = [no('instagram', 'Instagram is not connected. Connect it in Settings, under Accounts.'),
    no('youtube', 'YouTube is not connected. Connect it in Settings, under Accounts.'),
    no('facebook', 'Switched off for this video. Turn it on in Settings, under Publishing rules.')];
  assert.deepEqual(offLines(rows, []), ['Instagram and YouTube are not connected. Connect them in Settings, under Accounts.',
    'Facebook: Switched off for this video. Turn it on in Settings, under Publishing rules.']);
  assert.equal(head({ rows }).line, '');
});

test('without a finished video the cover row says so once, with no button that must fail', () => {
  const cover = planRows({ rows: [], choice: 'now', slot: null, picked: {}, tz: TZ, now: NOW, noVideo: true, covers: null, typed: { instagram: { caption: '', hashtags: '' }, youtube: { title: '', description: '' } }, lang: '', open: 'cover' }).find((r) => r.key === 'cover');
  assert.equal(cover.text, 'The cover comes from the finished video. Make the video first.');
  assert.equal(cover.open, false);
  assert.doesNotMatch(String(planRowView(cover)), /<button/);
});

test('the head has the button only when there is one, and keeps the place of the answer while the bar is away', () => {
  const state = { title: 'Check this video first', line: 'Why.', open: { href: '#/review/v1', label: 'Open Check' } };
  const away = String(headView({ line: '', action: {}, state, bar: false }));
  assert.match(away, /<h2>Check this video first<\/h2>.*<a class="btn k" href="#\/review\/v1">Open Check<\/a>/s);
  assert.match(away, /id="post-done"/);
  assert.doesNotMatch(String(headView({ line: '', action: {}, state, bar: true })), /id="post-done"/);
});

test('a live post: its link and its count, only from what the app holds', () => {
  const rows = [{ id: 'p1', state: 'published', remote_url: 'https://example.com/v/1' }, { id: 'p2', state: 'published', remote_url: 'javascript:alert(1)' }, { id: 'p3', state: 'scheduled' }];
  assert.deepEqual(liveIds(rows), ['p1', 'p2']);
  const live = liveFacts(rows, { p1: [{ metric: 'likes', value: 3, collected_at: '2026-12-06T02:30:00Z' }, { metric: 'views', value: 345, collected_at: '2026-12-06T02:30:00Z' }] }, NOW);
  assert.deepEqual(live.p1, { url: 'https://example.com/v/1', numbers: '345 views, 2 h ago' });
  assert.deepEqual(live.p2, { url: '', numbers: '' });
  assert.equal(live.p3, undefined);
  const out = String(statesView([{ key: 'youtube', name: 'YouTube Short', postId: 'p1', state: 'published', todo: '', word: 'Published', tone: 'ok', say: '' }], { state: {}, live, canExport: false, manual: [] }));
  assert.match(out, /345 views, 2 h ago/);
  assert.match(out, /href="https:\/\/example\.com\/v\/1" target="_blank" rel="noopener noreferrer">Open on YouTube<\/a>/);
  assert.doesNotMatch(out, /Nothing to do/);
});

test('This video is one folded line at the end; with nothing to offer it is not there', () => {
  assert.match(String(panelView({ cancel: true })), /<summary><b>This video<\/b> <span>Cancel it<\/span>/);
  assert.equal(String(panelView({})), '');
});

test('inside a sentence today and tomorrow have no capital', () => {
  const h = head({ now: Date.parse('2026-12-07T04:30:00Z'), states: [entry('youtube', 'scheduled')], posts: posts('youtube'), rows: taken(['instagram', 'youtube', 'facebook']) });
  assert.equal(h.title, 'Goes out tomorrow 6:30 pm');
});
