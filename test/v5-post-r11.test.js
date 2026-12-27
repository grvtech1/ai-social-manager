// Release 11, Post and Check: a daily limit moves the offered time, a failure that needs an impossible change is finished by hand,
// each failed row says one way and has that button, unknown accounts are not "not connected". Made-up fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { platformRows, slotFor } from '../public/v5/features/post/post.model.js';
import { linesFor, rowLeads } from '../public/v5/features/post/states.model.js';
import { statesView } from '../public/v5/features/post/states.view.js';
import { postHead, offLines, chooseRows } from '../public/v5/features/post/head.model.js';
import { planRows, goNotes } from '../public/v5/features/post/plan.model.js';
import { slipView } from '../public/v5/features/post/details.view.js';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';

const TZ = 'Asia/Kolkata';
const at = (text) => Date.parse(text);
const EVENING = at('2026-12-07T11:30:00Z'); // Monday 5:00 pm in India; YouTube's quota day (Pacific) ends at 1:30 pm India time tomorrow
const PKG = { platforms: { youtube: { title: 'Agents' }, instagram: { caption: 'Hi', hashtags: [], isAiGenerated: false } } };
const out = { id: 'p-instagram', platform: 'instagram', state: 'published', version_id: 'v1', approval_id: 'a1' };
const failed = (error, when = '2026-12-07T11:00:00Z') => ({ id: 'p-youtube', platform: 'youtube', state: 'failed', version_id: 'v1', approval_id: 'a1', scheduled_at: when, updated_at: when, last_error: error, mode: 'api' });
const detail = (posts, state = 'failed', targets = ['youtube', 'instagram']) => ({
  item: { id: 'c1', title: 'Agents', current_version_id: 'v1', approved_version_id: 'v1', targetPlatforms: targets, scheduled_at: null, state },
  version: { id: 'v1', package: PKG }, render: { id: 'r1', duration_s: 40 },
  approvals: [{ id: 'a1', version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: null }],
  posts, urls: { video: '/files/m/v.mp4', cover: '/files/m/c.png' },
});
const ACCOUNTS = { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } };
const settings = (youtube = {}) => ({ publishing: { timezone: TZ, platforms: ['youtube', 'instagram', 'facebook'], postTimes: { youtube: '18:30' }, youtube } });
const read = (posts, { state, accounts = ACCOUNTS, yt, now = EVENING } = {}) => {
  const data = fromDetail({ detail: detail(posts, state), accounts, settings: settings(yt), now });
  return { data, rows: platformRows(data.rowsInput) };
};
const youtube = (list) => list.find((x) => x.key === 'youtube');
const QUOTA = 'YouTube upload failed: quotaExceeded \u2014 no more today';
const TITLE = 'YouTube upload init failed: invalidTitle \u2014 Title is not allowed';
const after = { state: {}, moreOpen: [], canExport: true, manual: [{ kind: 'postedMyself', postId: null, key: 'facebook', at: null }], contentId: 'c1' };
const drawn = (s) => String(statesView(linesFor(s.data.states, s.rows), after));
/** The first button or link of the YouTube row, and whether it is black. */
const lead = (html) => {
  const row = html.slice(html.indexOf('lg-youtube'));
  const m = /<(button|a) [^>]*class="btn sm( k)? pa-btn"[^>]*>([^<]*)<\/(button|a)>/.exec(row);
  return m && { words: m[3], black: Boolean(m[2]), tag: m[0] };
};

test('after today\u2019s YouTube limit the offered time is one after it, unless YouTube is off', () => {
  const { data, rows } = read([failed(QUOTA)]);
  assert.deepEqual([slotFor(data, rows).date, slotFor(data, rows).time], ['2026-12-08', '18:30']);
  assert.equal(slotFor(data, rows).after, 'YouTube');
  const row = drawn({ data, rows }).split('lg-youtube')[1].split('<details class="pa-more"')[0];
  assert.doesNotMatch(row, /<button/, 'no button that would fail now: the one below is the way');
  assert.equal(rowLeads(data.states, rows), false, 'so the bar below is the black one');
  const off = rows.map((r) => (r.key === 'youtube' ? { ...r, on: false } : r));
  assert.equal(slotFor(data, off).date, '2026-12-07', 'the others can still go today');
  const morning = read([failed(QUOTA, '2026-12-07T03:00:00Z')], { now: at('2026-12-07T04:30:00Z') });
  assert.equal(slotFor(morning.data, morning.rows).date, '2026-12-07', 'the limit starts again at 1:30 pm, before the usual time');
  assert.match(youtube(morning.data.states).why.help, /^Try again after 1:30 pm\.$/);
  assert.equal(youtube(data.states).why.help, 'Try again tomorrow.');
});

test('the When row and the bar say why the time moved, and "Post now" says it cannot reach YouTube yet', () => {
  const { data, rows } = read([failed(QUOTA)]);
  const state = { rows, choice: 'slot', slot: slotFor(data, rows), picked: {}, tz: TZ, now: EVENING, covers: null, typed: { instagram: { caption: 'x', hashtags: '' }, youtube: { title: 't', description: '' } }, rules: data.rules, waits: data.waits };
  assert.equal(planRows(state).find((r) => r.key === 'when').note, 'after YouTube\u2019s daily limit');
  assert.deepEqual(goNotes(state), []);
  assert.ok(goNotes({ ...state, choice: 'now' }).includes('YouTube\u2019s limit is used up until tomorrow 1:30 pm.'));
});

test('a limit that has started again no longer holds anything', () => {
  const s = read([failed(QUOTA, '2026-12-05T11:00:00Z')]);
  assert.equal(slotFor(s.data, s.rows).date, '2026-12-07');
  assert.match(youtube(s.data.states).why.say, /was used up\. It has started again\.$/);
  assert.equal(youtube(s.data.states).todo, 'Press Try again to send it now.');
  assert.deepEqual([lead(drawn(s)).words, lead(drawn(s)).black], ['Try again', true]);
});

test('a look at the platform moves the time of the row, not the limit: nothing is held longer, and Try again stays black', () => {
  const looked = { ...failed(QUOTA, '2026-12-07T11:29:00Z'), recovery_hint: 'Nothing was found on YouTube. Nothing was sent now. Press Try again if you want to send it.' };
  for (const yt of [undefined, { uploadEarlyWithPublishAt: true }]) {
    const s = read([looked], { yt });
    assert.equal(slotFor(s.data, s.rows).date, '2026-12-07', 'the offered time is not moved');
    assert.equal(youtube(s.rows).canPost, true);
    assert.match(youtube(s.data.states).why.say, /was used up\. It may have started again\.$/);
    assert.deepEqual([lead(drawn(s)).words, lead(drawn(s)).black], ['Try again', true]);
  }
});

test('with early upload on, scheduling would upload now: YouTube is not offered until the limit starts again', () => {
  const { rows } = read([failed(QUOTA)], { yt: { uploadEarlyWithPublishAt: true } });
  assert.deepEqual([youtube(rows).canPost, youtube(rows).block], [false, 'limit']);
});

test('a change that is impossible now: nothing offers to send the same words, and "I posted it myself" is the button', () => {
  const s = read([out, failed(TITLE)], { state: 'published' });
  assert.deepEqual([youtube(s.rows).canPost, youtube(s.rows).block], [false, 'byHand']);
  assert.equal(chooseRows(s.rows, s.data.states).some((r) => r.key === 'youtube'), false, 'Where does not offer it');
  const html = drawn(s);
  assert.deepEqual([lead(html).words, lead(html).black], ['I posted it myself', true]);
  assert.match(html.slice(html.indexOf('<details class="pa-more"')), /data-after="tryAgain"/);
  assert.match(youtube(s.data.states).why.help, /Then press "I posted it myself"\.$/);
  assert.equal(rowLeads(s.data.states, s.rows), true);
});

test('a refusal he can still do something about: the sentence and the button are the same way', () => {
  const said = read([failed('YouTube upload failed: forbiddenPrivacy \u2014 Not allowed for this channel.')]);
  assert.equal(youtube(said.data.states).todo, 'Press Try again to send it now.');
  assert.equal(lead(drawn(said)).words, 'Try again');
  for (const [error, words, mark] of [
    [TITLE, 'Change the caption', /data-go="caption"/],
    ['YouTube upload init failed: invalidTags \u2014 bad', 'Change the tags', /data-go="tags"/],
    ['This video is 200 s long, longer than a YouTube Reel', 'Open Edit', /href="#\/edit\/c1"/],
  ]) {
    const s = read([failed(error)]);
    assert.deepEqual([lead(drawn(s)).words, lead(drawn(s)).black], [words, true], error);
    assert.match(lead(drawn(s)).tag, mark);
    assert.equal(rowLeads(s.data.states, s.rows), true, 'the bar below does not offer the same words in black');
  }
});

test('refused for what it says: only its own post offers it, until a new OK; another reason in the way is said first', () => {
  const held = read([failed(TITLE)]);
  assert.deepEqual([youtube(held.rows).canPost, youtube(held.rows).block], [false, 'refused']);
  assert.equal(youtube(held.rows).reason, 'YouTube refused it as it is. See its post above.');
  assert.equal(chooseRows(held.rows, held.data.states).some((r) => r.key === 'youtube'), false, 'Where does not offer it a second time');
  assert.equal(held.rows.find((r) => r.key === 'instagram').canPost, true, 'the others can go');

  const anew = { ...detail([failed(TITLE)]), approvals: [{ id: 'a2', version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: null }, { id: 'a1', version_id: 'v1', render_id: 'r1', decision: 'approved', revoked_at: '2026-12-07T11:10:00Z' }] };
  const rows = platformRows(fromDetail({ detail: anew, accounts: ACCOUNTS, settings: settings(), now: EVENING }).rowsInput);
  assert.equal(youtube(rows).canPost, true, 'a new OK offers it again');

  const two = read([failed(TITLE), { ...failed('Instagram said: caption is too long'), id: 'p-instagram', platform: 'instagram' }]);
  assert.deepEqual(two.rows.filter((r) => r.block === 'refused').map((r) => r.key), ['instagram', 'youtube']);

  const gone = read([failed(TITLE)], { accounts: { ...ACCOUNTS, youtube: { status: 'expired' } } });
  assert.equal(youtube(gone.rows).block, 'account', 'not connected comes first: Try again would fail');
  const long = { ...failed('This video is 200 s long. A Facebook Reel can be at most 90 seconds'), id: 'p-facebook', platform: 'facebook' };
  const cut = platformRows(fromDetail({ detail: { ...detail([long]), render: { id: 'r1', duration_s: 200 } }, accounts: ACCOUNTS, settings: settings(), now: EVENING }).rowsInput).find((r) => r.key === 'facebook');
  assert.deepEqual([cut.block, cut.fix], ['make', 'make'], 'the shorter cut can still be made here');
});

test('a locked slip says it only shows', () => {
  const html = String(slipView({ pkg: PKG, on: { youtube: true, meta: [] }, lock: 'Locked.' }));
  assert.match(html, /data-bg="toggle"[^>]*>See them</);
});

test('accounts that could not be read are not "not connected"', () => {
  const queued = { ...failed(''), state: 'scheduled', scheduled_at: '2026-12-08T13:00:00Z' };
  const s = read([queued], { state: 'scheduled', accounts: null });
  assert.equal(youtube(s.rows).block, 'unknown');
  assert.doesNotMatch(youtube(s.rows).reason, /connect/i);
  const head = postHead({ states: s.data.states, posts: [queued], rows: s.rows, approvalId: 'a1', contentId: 'c1', tz: TZ, now: EVENING });
  assert.match(head.title, /^Goes out /);
  const none = read([], { state: 'approved', accounts: null });
  const empty = postHead({ rows: none.rows, approvalId: 'a1', contentId: 'c1', tz: TZ, now: EVENING });
  assert.deepEqual([empty.title, empty.open], ['Your accounts could not be read', null]);
  assert.deepEqual(offLines(none.rows, []), ['The app could not read your accounts. Reload the page.']);
});

test('a failed make with no button says where he can make it again', () => {
  const video = (over) => ({
    item: { id: 'c1', state: 'review_required', current_version_id: 'v1' }, version: { id: 'v1', version_no: 1, package: {} },
    render: { status: 'failed', id: 'r1' }, qc: null, urls: {}, posts: [], ...over,
  });
  const page = (over) => String(reviewView(reviewModel(video(over), { tz: TZ })));
  const imported = page({ version: { id: 'v1', version_no: 1, package: {}, created_by: 'import' } });
  assert.match(imported, /Make it again where you made it, then import it\./);
  assert.doesNotMatch(imported, /on this page/);
  const presenter = page({ version: { id: 'v1', version_no: 1, package: { presenter: { mode: 'animated' } } } });
  assert.match(presenter, /Make it again on the Make screen\./);
  assert.match(presenter, /href="#\/make\/c1"/);
  assert.match(page({}), /You can make it again below, under &quot;Change something&quot;\./);
  assert.doesNotMatch(String(reviewView(reviewModel(video({}), { tz: TZ }), { slots: [{}] })), /rv-slot/, 'nothing to approve: there is no video');
});

test('posting by hand is one folded line under the posts, and stands open while it asks', () => {
  const s = read([out, failed(TITLE)], { state: 'published' });
  const html = drawn(s);
  assert.match(html, /<details class="by-hand pa-hand"><summary>Upload it yourself<\/summary>/);
  const inside = html.slice(html.indexOf('pa-hand'));
  assert.match(inside, /I posted it on Facebook myself[\s\S]*Export for a manual upload/);
  const asking = String(statesView(s.data.states, { ...after, state: { step: 'confirm', action: after.manual[0], input: { url: '' } } }));
  assert.match(asking, /<details class="by-hand pa-hand" open>/);
  const only = String(statesView(s.data.states, { ...after, exportOnly: true }));
  assert.match(only, /<details class="by-hand pa-hand" open>/, 'the app sends nothing itself: by hand is the only way');
});
