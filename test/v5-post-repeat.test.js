// 2 Jan: YouTube did not get a repaired film, because its YouTube title was the one of the film it replaces. The row said "Press Try again to
// send it now", and every try was stopped again. Now the row says what is the same and since when, and has the one button that leads on; and
// Where says it before the video is planned. Pure models and views, with the in-memory server of the row buttons; made-up values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { afterApi } from '../public/v5/features/post/after-post.api.js';
import { createAfterPost } from '../public/v5/features/post/after-post.flow.js';
import { offersFor } from '../public/v5/features/post/catch-up.model.js';
import { findAction } from '../public/v5/features/post/after-post.model.js';
import { sendsNow } from '../public/v5/features/post/details.model.js';
import { failOf } from '../public/v5/features/post/fail.model.js';
import { postHead } from '../public/v5/features/post/head.model.js';
import { outLocks, planRows } from '../public/v5/features/post/plan.model.js';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { mainAction, platformRows, repeatKey, togglePlatform } from '../public/v5/features/post/post.model.js';
import { platformsView } from '../public/v5/features/post/post.view.js';
import { linesFor, postStates, rowLeads } from '../public/v5/features/post/states.model.js';
import { statesView } from '../public/v5/features/post/states.view.js';
import { PLAN as W } from '../public/v5/strings/en.post-plan.js';
import { standIn, NOW, TZ } from './v5-after-post-standin.mjs';

const OLD = 'https://www.youtube.com/shorts/OLDvideo001';
const SAME_TITLE = `A video with this YouTube title is already on YouTube (${OLD} on 2026-12-01)`;
const SAME_FILE = `This video file is already on YouTube (${OLD} on 2026-12-01)`;
const BEFORE = `This video is already on YouTube (${OLD} on 2026-12-01)`; // the sentence until 2 Jan: on his failed posts it stays
const row = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v2', mode: 'publish', scheduled_at: '2026-12-07T03:00:00Z', updated_at: '2026-12-07T03:00:05Z', last_error: SAME_TITLE, recovery_hint: 'Nothing was uploaded.', ...over });
const live = (platform) => row({ id: `p-${platform}`, platform, state: 'published', last_error: null, recovery_hint: null });
const why = (last_error) => failOf(row({ last_error }), { tz: TZ, now: NOW });
const states = (posts, over = {}) => postStates({ posts, approvals: [{ id: 'a1', revoked_at: null }], versionId: 'v2', currentApprovalId: 'a1', itemState: 'published', tz: TZ, now: NOW, ...over });

test('the reason says what is the same and since when, and never to try again', () => {
  const says = { [SAME_TITLE]: /^A video with the same YouTube title went out on 1 Dec, so/, [SAME_FILE]: /^The same video file went out on YouTube on 1 Dec, so/, [BEFORE]: /^A video with the same YouTube title, or the same file, went out on 1 Dec, so/ };
  for (const [message, said] of Object.entries(says)) {
    const got = why(message);
    assert.deepEqual([got.cause, got.link, got.connect, got.fix, got.hand, got.wait], ['repeat', OLD, '', '', false, false], message);
    assert.match(got.say, said);
    assert.match(got.help, /^If this one takes its place, send it as a new video and hide the old one in YouTube Studio\.$/);
    assert.doesNotMatch(`${got.say} ${got.help}`, /[Tt]ry again|web address/);
  }
});

test('only an address of YouTube becomes a link; without one the reason still reads', () => {
  for (const address of ['published', 'javascript:alert(1)', 'https://youtube.com.example.org/shorts/OLDvideo001', 'http://www.youtube.com/shorts/OLDvideo001', 'file:///C:/x']) {
    const got = why(`This video file is already on YouTube (${address} on 2026-12-01)`);
    assert.deepEqual([got.cause, got.link], ['repeat', ''], address);
    assert.match(got.say, /went out on YouTube on 1 Dec/);
  }
  for (const address of ['https://youtu.be/OLDvideo001', 'https://youtube.com/watch?v=OLDvideo001']) assert.equal(why(`This video file is already on YouTube (${address} on 2026-12-01)`).link, address, 'a link he pasted himself');
});

test('a sentence of a platform that only looks like the app\'s own is read by the same rule, and a very long one does not hold the page', () => {
  const sneaky = why(`Refused (https://youtu.be/other000001 on 2026-11-11). This video file is already on YouTube (${OLD} on 2026-12-01)`);
  assert.deepEqual([sneaky.cause, sneaky.link], ['repeat', OLD]);
  assert.notEqual(why(`This video file is already on YouTube (${OLD} on 2026-99-99)`).cause, 'repeat', 'not a day: the page still draws');
  const from = performance.now();
  why(`YouTube upload failed: ${'('.repeat(40_000)}`);
  assert.ok(performance.now() - from < 500);
});

test('a look at the channel on that row says what it found, without sending him to a button that is not there', () => {
  const looked = (part, over = {}) => states([row({ recovery_hint: `The app looked. Nothing was sent now. Press Try again if you want ${part}.`, ...over })])[0].looked.text;
  assert.match(looked('to send it'), /The video is not there\. Nothing was sent\.$/);
  assert.match(looked('it to go on'), /already there\. Nothing was sent\.$/);
  assert.match(looked('to send it', { last_error: 'YouTube upload failed: backendError' }), /Press Try again to send it\.$/, 'where the button is there');
});

test('the row: one black button that leads on, the old video beside it, the rest under More', () => {
  const [entry] = states([row()]);
  const markup = String(statesView([entry], { state: { step: null }, limited: [], manual: [], canExport: false, tz: TZ, contentId: 'c1', live: {} }));
  assert.match(markup, /<button type="button" class="btn sm k pa-btn" data-after="sendNew" data-key="youtube">Send it as a new video<\/button><a class="btn sm pa-btn" href="https:\/\/www\.youtube\.com\/shorts\/OLDvideo001" target="_blank" rel="noopener noreferrer">Open the old video<\/a><details class="pa-more"/);
  const more = markup.slice(markup.indexOf('<details class="pa-more"'));
  for (const kind of ['postedMyself', 'checkPlatform', 'cancelPost']) assert.match(more, new RegExp(`data-after="${kind}"`), kind);
  assert.doesNotMatch(markup, /Try again|a web address/);
  assert.equal(rowLeads([entry], [{ key: 'youtube', canPost: false, block: 'refused' }]), true, 'the bar below has no second black button');
});

test('no send button where nothing may be sent: export only, or an OK that is gone', () => {
  assert.equal(states([row()], { exportOnly: true })[0].act.primary, null);
  const gone = states([row()], { currentApprovalId: null, itemState: 'review_required' })[0];
  assert.deepEqual([gone.act.primary, gone.why.help], [null, ''], 'nor the advice to press it');
  const closed = states([row(), live('instagram')], { currentApprovalId: null, approvals: [] }).find((e) => e.key === 'youtube');
  assert.deepEqual([closed.act.primary, closed.why.help], [null, ''], 'out elsewhere, and no OK can be given any more');
  assert.match(closed.why.say, /A video with the same YouTube title/, 'why it did not go out stays');
  const paused = states([row()], { paused: true })[0];
  assert.equal(paused.act.primary.kind, 'sendNew');
  assert.match(paused.todo, /^Publishing is paused\./);
  assert.doesNotMatch(paused.todo, /Try again/);
});

/** The row's buttons against the in-memory server. */
function rig(rows = [row()]) {
  const server = standIn({ rows });
  const find = (kind, key) => findAction(linesFor(states(server.posts), [{ key: 'youtube', canPost: false, block: 'refused' }]), kind, key);
  const flow = createAfterPost({ calls: afterApi(server.api), contentId: 'c1', reload: () => server.api('GET', '/api/content/c1'), find, context: () => ({ tz: TZ, posts: [] }), now: () => NOW, phone: () => false });
  return { server, flow, press: () => flow.press(find('sendNew', 'youtube')) };
}

test('"Send it as a new video" asks first; only his yes sends it, and says to the server that he knows', async () => {
  const { server, flow, press } = rig();
  await press();
  assert.deepEqual([flow.state().step, flow.state().focus, server.calls.length], ['confirm', 'confirm', 0]);
  const question = String(statesView(states(server.posts), { state: flow.state(), limited: [], manual: [], canExport: false, tz: TZ, contentId: 'c1', live: {} }));
  assert.match(question, /Send it to YouTube as a new video\?/);
  assert.match(question, /<details class="pa-more" data-key="youtube"><summary>/, 'the question is not about what is under More: it stays shut');
  assert.match(question, /data-after="no"[^>]*>Cancel<\/button><button[^>]*data-after="go"[^>]*>Yes, send it</);
  flow.cancel();
  assert.deepEqual([flow.state().step, server.calls.length], [null, 0], 'Cancel sends nothing');
  await press();
  await flow.submit();
  assert.deepEqual(server.writes().map((c) => [c.path, c.body]), [['/api/posts/p1/retry', { youtubeRepeatOk: true }]]);
  assert.equal(flow.state().done, 'Queued again on YouTube.');
});

test('a plain Try again never carries that yes', async () => {
  const { server, flow } = rig([row({ last_error: 'Network error calling YouTube' })]);
  await flow.press(findAction(states(server.posts), 'tryAgain', 'youtube'));
  assert.deepEqual(server.writes().map((c) => c.body), [{}]);
});

test('unsaved words hold the question and its yes, as they hold Try again', () => {
  assert.equal(sendsNow({ afterKind: 'sendNew' }), true);
  assert.equal(sendsNow({ afterKind: 'go', open: 'sendNew' }), true);
  assert.equal(sendsNow({ afterKind: 'no', open: 'sendNew' }), false);
  assert.equal(sendsNow({ afterKind: 'go', open: 'cancelPost' }), false);
});

const detail = (over = {}) => ({
  item: { id: 'c1', state: 'approved', targetPlatforms: ['instagram', 'youtube'] }, version: { id: 'v2', package: { platforms: { youtube: { title: 'One title' }, instagram: { caption: 'x' } } } }, render: { id: 'r1', duration_s: 40 },
  approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }], posts: [], youtubeRepeat: { same: 'title', at: '2026-11-30T19:30:00.000Z' }, ...over,
});
const connected = { instagram: { status: 'connected' }, youtube: { status: 'connected' }, facebook: { status: 'connected' } };
const data = (over = {}, accounts = connected) => fromDetail({ detail: detail(over), accounts, settings: { publishing: { timezone: TZ, platforms: ['instagram', 'youtube', 'facebook'], mode: 'publish_approved' } }, now: NOW });
const rowsOf = (d, repeatOk = false) => platformRows({ ...d.rowsInput, repeatOk });
const youtube = (rows) => rows.find((r) => r.key === 'youtube');

test('before it is planned: YouTube is off and says why, with one button; the others stay on', () => {
  const rows = rowsOf(data());
  const yt = youtube(rows);
  assert.deepEqual([yt.on, yt.canPost, yt.fix, yt.block], [false, false, 'repeat', 'repeat']);
  assert.equal(yt.reason, 'A video with this YouTube title went out on 1 Dec. Change the title under Caption, or send this one too.', 'the day of his own clock: 1 am on 1 Dec in India');
  assert.deepEqual(rows.filter((r) => r.on).map((r) => r.key), ['instagram', 'facebook']);
  assert.match(String(platformsView(rows)), /<button type="button" class="btn sm" data-repeat="ok">Send it to YouTube too<\/button>/);
  const where = (list) => planRows({ rows: list, choice: 'now', slot: null, picked: {}, tz: TZ, now: NOW, covers: null, typed: { instagram: { caption: 'x' }, youtube: { title: 'One title' } }, lang: '', unsaved: false }).find((r) => r.key === 'where');
  assert.deepEqual([where(rows).note, where(rows).open, where(rows).needs], [W.ytWaits, true, true], 'it stands open: he cannot plan past it by accident');
  assert.match(youtube(rowsOf(data({ youtubeRepeat: { same: 'file', at: '2026-12-01T10:00:00.000Z' } }))).reason, /^This video file went out on YouTube on 1 Dec\./);

  const sure = rowsOf(data(), true);
  assert.deepEqual([youtube(sure).on, youtube(sure).canPost, youtube(sure).reason], [true, true, '']);
  assert.match(youtube(sure).note, /The one from 1 Dec stays on YouTube until you hide it there\./);
  assert.deepEqual([where(sure).note, where(sure).open], ['', false]);
});

test('the request says that he knows, only when he said so and YouTube is on', () => {
  const body = (rows) => mainAction({ rows, choice: 'now', tz: TZ, now: NOW, approvalId: 'a1' }).body;
  assert.deepEqual(body(rowsOf(data())), { platforms: ['instagram', 'facebook'], expectedApprovalId: 'a1' });
  assert.deepEqual(body(rowsOf(data(), true)), { platforms: ['instagram', 'youtube', 'facebook'], youtubeRepeatOk: detail().youtubeRepeat.at, expectedApprovalId: 'a1' }, 'and which one he was told of');
  assert.equal(body(togglePlatform(rowsOf(data(), true), 'youtube')).youtubeRepeatOk, undefined, 'YouTube switched off again');
  assert.equal(body(rowsOf(data({ youtubeRepeat: null }), true)).youtubeRepeatOk, undefined, 'there is no repeat');
});

test('his yes belongs to this version and the upload he was told of', () => {
  const keys = [data(), data({ youtubeRepeat: { same: 'title', at: '2026-12-01T10:00:00.000Z' } }), data({ version: { id: 'v3', package: {} } })].map(repeatKey);
  assert.equal(new Set(keys).size, 3);
  assert.equal(repeatKey(data()), keys[0]);
});

test('out on the others already: its title cannot be changed any more, so nothing opens the words and nothing sends him there', () => {
  const out = (over = {}) => data({ item: { id: 'c1', state: 'published', targetPlatforms: ['instagram', 'youtube'] }, posts: [live('facebook'), live('instagram')], ...over });
  const d = out();
  const rows = rowsOf(d);
  assert.deepEqual([youtube(rows).fix, youtube(rows).reason], ['repeat', 'A video with this YouTube title went out on 1 Dec. Leave YouTube off, or send this one too.']);
  assert.ok(outLocks('published', d.states, rows)?.caption, 'a new version would end the OK that YouTube still needs');
  assert.ok(outLocks('published', d.states, rowsOf(d, true)));
  assert.match(youtube(rowsOf(out({ posts: [live('facebook'), row({ state: 'missed', last_error: null })] }))).reason, /Leave YouTube off/);
  const over = out({ approvals: [] }); // its OK is gone for good: no main button, so no question either
  assert.deepEqual([over.closed, youtube(rowsOf(over)).fix], [true, null]);
});

test('a post that missed its time and would be a repeat: his yes stands under Where, so only the main button sends it', () => {
  const d = data({ posts: [row({ state: 'missed', last_error: null })] });
  const [no, yes] = [rowsOf(d), rowsOf(d, true)];
  for (const rows of [no, yes]) {
    const [entry] = linesFor(d.states, rows);
    assert.deepEqual([entry.act.primary, entry.act.secondary], [null, null], 'no button here that would leave his yes behind');
    assert.match(entry.todo, /shown under Where/);
    assert.deepEqual(offersFor({ offers: [{ key: 'p1@x', postId: 'p1', contentId: 'c1', platform: 'youtube' }] }, { contentId: 'c1', states: d.states, rows }), [], 'nor "Post it now"');
  }
  assert.equal(mainAction({ rows: yes, choice: 'now', tz: TZ, now: NOW, approvalId: 'a1' }).body.youtubeRepeatOk, detail().youtubeRepeat.at);
  const looked = data({ posts: [row({ last_error: 'YouTube upload failed: backendError', recovery_hint: 'The app looked. Nothing was sent now. Press Try again if you want to send it.' })] });
  assert.match(looked.states[0].looked.text, /Press Try again to send it\.$/);
  assert.match(linesFor(looked.states, rowsOf(looked))[0].looked.text, /The video is not there\. Nothing was sent\.$/, 'nor the advice to press a button that is not there');
  const free = data({ posts: [row({ state: 'missed', last_error: null })], youtubeRepeat: null });
  assert.notEqual(linesFor(free.states, rowsOf(free))[0].act.primary, null, 'with no repeat its own buttons stay');
});

test('what stands in the way first is said first: no account, or already on YouTube', () => {
  assert.equal(youtube(rowsOf(data({}, { ...connected, youtube: { status: 'disconnected' } }))).block, 'account');
  assert.equal(youtube(rowsOf(data({ posts: [live('youtube')] }))).block, 'posted');
});

test('his film of 2 Jan: out on two platforms, stopped on YouTube. One place leads on, the post itself', () => {
  const d = data({ item: { id: 'c1', state: 'published', targetPlatforms: ['instagram', 'youtube'] }, posts: [live('facebook'), live('instagram'), row({ last_error: BEFORE })] });
  const rows = rowsOf(d);
  assert.deepEqual(rows.map((r) => [r.key, r.canPost, r.block]), [['instagram', false, 'posted'], ['youtube', false, 'refused'], ['facebook', false, 'posted']]);
  assert.equal(linesFor(d.states, rows).find((s) => s.key === 'youtube').act.primary.kind, 'sendNew');
  assert.equal(postHead({ states: d.states, posts: [], rows, detail: detail(), approvalId: 'a1', contentId: 'c1', tz: TZ, now: NOW }).title, 'YouTube did not post. Posted on Instagram and Facebook.');
  // A new title is a new version with its own OK: the old stop no longer holds YouTube back.
  const again = data({ version: { id: 'v3', package: { platforms: { youtube: { title: 'Another' } } } }, approvals: [{ id: 'a2', version_id: 'v3', render_id: 'r1', decision: 'approved', revoked_at: null }], posts: [row()], youtubeRepeat: null });
  assert.equal(youtube(rowsOf(again)).canPost, true);
});
