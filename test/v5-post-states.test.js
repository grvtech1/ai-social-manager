// W3.2 S3 "Post states": the Post screen says what each post is doing and what to do about it, never offers a second copy of
// a video that is on the platform, and the Home "Posted" column opens it. Pure models and views only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { postStates, postingDone, settled, linesFor } from '../public/v5/features/post/states.model.js';
import { statesView } from '../public/v5/features/post/states.view.js';
import { platformRows, mainAction, ON_PLATFORM_STATES } from '../public/v5/features/post/post.model.js';
import { fromDetail } from '../public/v5/features/post/post.data.js';
import { headView } from '../public/v5/features/post/post.view.js';
import { goView } from '../public/v5/features/post/plan.view.js';
import { pointed } from '../public/v5/features/post/post.links.js';
import { reasonNoOk } from '../public/v5/features/post/decide.wire.js';
import { detailOf } from './v5-post-decide-standin.mjs';
import { STRINGS } from '../public/v5/strings/en.js';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';
import { POST_STATES } from '../src/publishing/post-states.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-12-07T04:30:00Z'); // Mon 7 Dec 2026, 10:00 in India
const post = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'published', version_id: 'v2', approval_id: 'a1', scheduled_at: '2026-12-10T11:00:00Z', ...over });
const OK = Object.freeze({ id: 'a1', revoked_at: null, revoked_reason: null });
const revoked = (reason) => ({ id: 'a1', revoked_at: '2026-12-07T00:00:00Z', revoked_reason: reason });
const statesOf = (posts, over = {}) => postStates({ posts, approvals: [OK], versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW, ...over });
const one = (row, over) => statesOf([row], over)[0];
const CONNECTED = Object.freeze({ instagram: { status: 'connected' }, youtube: { status: 'connected' }, facebook: { status: 'connected' } });

test('every state the app knows has its own word and one line on what to do', () => {
  const unknown = one(post({ state: 'something_new' }));
  for (const state of POST_STATES) {
    const entry = one(post({ state }));
    assert.ok(entry.word && (entry.todo || state === 'published'), state); // a published post has nothing to do, so it says nothing
    assert.notEqual(entry.word, unknown.word, `${state} has no text of its own`);
  }
});

test('the words, one per state', () => {
  const word = (state, over) => one(post({ state, ...over })).word;
  assert.deepEqual(['pending', 'scheduled', 'scheduled_remote', 'uploading', 'processing_remote', 'needs_reconciliation', 'held_for_review'].map((s) => word(s)),
    ['Queued', 'Scheduled', 'Scheduled', 'Sending', 'Processing on the platform', 'Upload outcome unknown', 'Approval needed again']);
  assert.deepEqual(['published', 'failed', 'missed', 'uploaded_private', 'uploaded_unlisted', 'cancelled'].map((s) => word(s)),
    ['Published', 'Failed', 'Missed', 'Private upload', 'Unlisted upload', 'Cancelled']);
});

test('a scheduled post says when it goes out', () => {
  assert.equal(one(post({ state: 'scheduled' })).todo, 'Goes out Thu 4:30 pm.');
  assert.equal(one(post({ state: 'scheduled', scheduled_at: null })).todo, 'Goes out at the set time.');
});

test('an unknown upload asks him to look only when the app cannot tell', () => {
  // The buttons named are the ones this panel now has (after-post.model.js; the video page has the same two, videos.api.js checkStatus).
  const todo = (over) => one(post({ state: 'needs_reconciliation', ...over })).todo;
  assert.equal(todo({ needsManualCheck: true }), 'Look at YouTube. If the video is there, press I posted it myself. If it is not, press Try again.');
  assert.equal(todo({ needsManualCheck: true, retryBlocked: true }), 'Look at YouTube. If the video is there, press I posted it myself. If it is not, press Not on my account.');
  assert.equal(todo({ needsManualCheck: true, checking: true }), 'Look at YouTube. The app is checking it right now. If the video is there, press I posted it myself.');
  assert.equal(todo({ needsManualCheck: false }), 'The app has not confirmed it yet. Do not post it a second time. Look here again later.');
});

test('a state the app does not know says it needs attention', () => {
  const entry = one(post({ state: 'something_new' }), { itemState: 'review_required' });
  assert.equal(entry.word, 'Needs attention');
  assert.equal(entry.todo, 'Open Check to see what happened.');
});

test('a held post says what changed, in the app’s own words', () => {
  const held = (reason) => one(post({ state: 'held_for_review' }), { approvals: [revoked(reason)], currentApprovalId: null, itemState: 'review_required' }).todo;
  assert.equal(held('cover changed after approval'), 'The cover changed after your approval. Look at it and approve again in Check.');
  assert.equal(held('quality checks changed before publishing'), 'The quality checks changed after your approval. Look at the video and approve again in Check.');
  assert.equal(held('sources changed before publishing'), 'A source changed after your approval. Check the sources and approve again in Check.');
  assert.equal(held('something else'), 'Something changed after your approval. Look at the video and approve again in Check.');
});

test('after the new approval, a held post says to send it, not to approve again', () => {
  const entry = one(post({ state: 'held_for_review' }), { approvals: [revoked('sources changed before publishing'), { id: 'a2', revoked_at: null }], currentApprovalId: 'a2' });
  assert.equal(entry.word, 'Held');
  assert.equal(entry.todo, 'You approved it again. Choose a time below and post it.');
});

test('a scheduled or queued post whose approval was taken back never reads Scheduled', () => {
  for (const state of ['scheduled', 'pending']) {
    const entry = one(post({ state }), { approvals: [revoked('cover changed after approval')], currentApprovalId: null });
    assert.equal(entry.word, 'Approval needed again');
  }
});

test('a queued post whose approval was taken back names the way out: the server refuses a second one until it is cancelled', () => {
  for (const state of ['scheduled', 'pending']) {
    const taken = one(post({ state }), { approvals: [revoked('cover changed after approval')], currentApprovalId: null, itemState: 'review_required' });
    // Approve FIRST: cancelling the last queued post moves the video to "approved", where approving is refused (publisher.js cancelPost).
    // The Cancel this post button is offered only after the new approval (after-post.model.js), for that reason.
    assert.equal(taken.todo, 'It will not go out until you approve the video again. Approve it in Check, then press Cancel this post and post it again.');
    assert.equal(taken.act.primary, null);
    const again = one(post({ state }), { approvals: [revoked('cover changed after approval')], currentApprovalId: 'a2' });
    assert.equal(again.todo, 'It will not go out like this. Press Cancel this post, then post it again.');
    assert.equal(again.act.primary.kind, 'cancelPost');
  }
});

// Only a video in review can be approved (content/store.js approve), and a published one never goes back there.
test('after another platform has published, a held or ended post does not ask for an approval that cannot be given', () => {
  const closed = 'It will not go out. A video that is already published cannot be approved again.';
  for (const state of ['held_for_review', 'failed', 'missed', 'cancelled', 'scheduled']) {
    const entry = one(post({ state }), { approvals: [revoked('sources changed before publishing')], currentApprovalId: null, itemState: 'published' });
    assert.equal(entry.todo, closed, state);
    assert.equal(entry.open, false, state);
  }
});

test('an ended post without an approval says to approve first; a cancelled video says it will not go out', () => {
  for (const state of ['failed', 'missed', 'cancelled']) {
    const entry = one(post({ state }), { currentApprovalId: null, itemState: 'review_required' });
    assert.equal(entry.todo, 'It did not go out. Approve the video in Check, then post it again.', state);
    const gone = one(post({ state }), { currentApprovalId: null, itemState: 'cancelled' });
    assert.equal(gone.todo, 'It will not go out. This video was cancelled.', state);
    assert.equal(gone.open, false, state);
  }
});

// A missed or cancelled sibling post moves a held video to "approved" without an approval (publisher.js); approve() then
// refuses (only a video in review is approved) and nothing moves it back: only a new version helps.
test('an approved video with no approval says to make a new version, and offers no post button', () => {
  const text = 'It cannot be approved as it is. Edit the video to make a new version, then approve that.';
  for (const state of ['held_for_review', 'scheduled', 'failed', 'missed', 'cancelled']) {
    const entry = one(post({ state }), { approvals: [revoked('cover changed after approval')], currentApprovalId: null, itemState: 'approved' });
    assert.equal(entry.todo, text, state);
    assert.equal(entry.open, false, state);
  }
  const data = dataOf([post({ platform: 'instagram', state: 'held_for_review' }), post({ state: 'missed' })], {
    item: { id: 'cnt_1', title: 'T', state: 'approved', current_version_id: 'v2', targetPlatforms: ['youtube', 'instagram'] }, approvals: [revoked('cover changed after approval')] });
  assert.equal(data.closed, true);
  assert.equal(postingDone(platformRows(data.rowsInput), data.states, data.closed), true);
  // An approved video WITH its approval is open as before.
  assert.equal(one(post({ state: 'failed' }), { itemState: 'approved' }).todo, 'Press Try again to send it now.');
});

test('a rejected or cancelled video never asks for an approval', () => {
  const words = { rejected: 'It will not go out. This video was rejected.', cancelled: 'It will not go out. This video was cancelled.' };
  for (const [itemState, text] of Object.entries(words)) {
    for (const state of ['held_for_review', 'scheduled', 'failed', 'missed', 'cancelled']) {
      const entry = one(post({ state }), { approvals: [revoked('rejected')], currentApprovalId: null, itemState });
      assert.equal(entry.todo, text, `${itemState} ${state}`);
      assert.equal(entry.open, false, `${itemState} ${state}`);
    }
  }
});

test('when no approval can be given any more, the screen has no post button asking for one', () => {
  const held = [post({ platform: 'instagram' }), post({ platform: 'youtube', state: 'held_for_review' })];
  const data = dataOf(held, { item: { id: 'cnt_1', title: 'T', state: 'published', current_version_id: 'v2', targetPlatforms: ['youtube', 'instagram'] },
    approvals: [revoked('sources changed before publishing')] });
  const rows = platformRows(data.rowsInput);
  assert.equal(data.closed, true);
  assert.equal(postingDone(rows, data.states, data.closed), true);
  assert.equal(settled(rows, data.states, data.closed), true);
  // With the approval still there, the same video can go to the platforms it has not reached.
  const open = dataOf([post({ platform: 'instagram' })], { item: { id: 'cnt_1', title: 'T', state: 'published', current_version_id: 'v2', targetPlatforms: ['youtube', 'instagram'] } });
  assert.equal(open.closed, false);
  assert.equal(postingDone(platformRows(open.rowsInput), open.states, open.closed), false);
});

test('in Export only mode a queued post does not say when it goes out', () => {
  const data = fromDetail({ detail: detail([post({ state: 'scheduled' })]), accounts: CONNECTED, settings: { publishing: { timezone: TZ, mode: 'export_only' } }, now: NOW });
  assert.equal(data.states[0].todo, 'Publishing is set to Export only, so it will not go out from the app.');
});

test('a queued post does not promise a time that has passed, or any time while publishing is paused', () => {
  assert.equal(one(post({ state: 'scheduled', scheduled_at: '2026-12-07T04:00:00Z' })).todo, 'Its time has passed and it has not gone out yet. Wait a little.');
  for (const state of ['scheduled', 'pending']) {
    assert.equal(one(post({ state }), { paused: true }).todo, 'Publishing is paused. It will not go out until publishing is turned back on in Settings, under Stop and pause.', state);
  }
  assert.equal(one(post({ state: 'scheduled_remote' }), { paused: true }).todo, 'YouTube publishes it on its own.');
  const data = fromDetail({ detail: detail([post({ state: 'scheduled' })]), accounts: CONNECTED, settings: { publishing: { timezone: TZ } }, ops: { paused: { publishing: true } }, now: NOW });
  assert.match(data.states[0].todo, /paused/);
});

test('an upload that is not finished is not called scheduled', () => {
  for (const state of ['uploading', 'processing_remote', 'needs_reconciliation']) {
    assert.equal(rowOf(dataOf([post({ state, version_id: 'v1' })]), 'youtube').reason, 'An upload to YouTube is not finished yet.', state);
  }
});

test('the server’s hint is never shown; its error text only as the reason of a failed post (fail.model.js)', () => {
  for (const state of POST_STATES) {
    const entries = statesOf([post({ state, recovery_hint: 'HINT-TEXT', last_error: 'ERROR-TEXT' })]);
    const markup = String(statesView(entries));
    assert.ok(!markup.includes('HINT-TEXT'), state);
    assert.equal(markup.includes('ERROR-TEXT'), state === 'failed', state);
  }
});

// Rows come newest first, as GET /api/content/:id sends them.
test('one entry per platform: published first', () => {
  const entries = statesOf([post({ id: 'new', state: 'cancelled' }), post({ id: 'old', state: 'published', version_id: 'v1' })]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].word, 'Published');
});

test('a copy that is on the platform comes before a queued one, and a queued one before an ended one', () => {
  assert.equal(statesOf([post({ state: 'scheduled' }), post({ state: 'uploaded_private', version_id: 'v1' })])[0].word, 'Private upload');
  assert.equal(statesOf([post({ state: 'failed' }), post({ state: 'scheduled' })])[0].word, 'Scheduled');
  assert.equal(statesOf([post({ state: 'missed' }), post({ state: 'failed' })])[0].word, 'Missed');
});

test('an ended post of an older version is not shown', () => {
  assert.deepEqual(statesOf([post({ state: 'failed', version_id: 'v1' })]), []);
  assert.deepEqual(statesOf([]), []);
});

test('platforms come in the screen’s order, and nothing can be changed by the caller', () => {
  const entries = statesOf([post({ platform: 'facebook' }), post({ platform: 'youtube' }), post({ platform: 'instagram' })]);
  assert.deepEqual(entries.map((e) => e.key), ['instagram', 'youtube', 'facebook']);
  assert.ok(Object.isFrozen(entries) && entries.every(Object.isFrozen));
});

test('the panel shows the platform, the word and the line; with no posts it is empty', () => {
  const markup = String(statesView(statesOf([post({ state: 'failed' })])));
  assert.match(markup, /Your posts/);
  assert.match(markup, /YouTube Short/);
  assert.match(markup, /Failed/);
  assert.match(markup, /Press Try again to send it now\./);
  assert.equal(String(statesView([])), '');
});

// ---- no second copy ----

const detail = (posts, over = {}) => ({
  item: { id: 'cnt_1', title: 'T', current_version_id: 'v2', targetPlatforms: ['youtube', 'instagram'] },
  version: { id: 'v2', package: {} }, render: { id: 'r1', duration_s: 40 }, urls: { fb: '/files/a.mp4' },
  approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }], posts, ...over,
});
const dataOf = (posts, over) => fromDetail({ detail: detail(posts, over), accounts: CONNECTED, settings: { publishing: { timezone: TZ, platforms: ['youtube', 'instagram', 'facebook'] } }, now: NOW });
const rowOf = (data, key) => platformRows(data.rowsInput).find((r) => r.key === key);

test('a private or unlisted upload is not offered again, also from an older version', () => {
  for (const state of ['uploaded_private', 'uploaded_unlisted']) {
    for (const version_id of ['v2', 'v1']) {
      const row = rowOf(dataOf([post({ state, version_id })]), 'youtube');
      assert.equal(row.canPost, false, `${state} ${version_id}`);
      assert.equal(row.reason, 'Already uploaded to YouTube.');
    }
  }
});

test('an older version’s copy that is on its way or unknown blocks too, as the server does', () => {
  for (const state of ['uploading', 'processing_remote', 'scheduled_remote', 'needs_reconciliation']) {
    assert.equal(rowOf(dataOf([post({ state, version_id: 'v1' })]), 'youtube').canPost, false, state);
  }
  for (const state of ['scheduled', 'failed', 'cancelled']) {
    assert.equal(rowOf(dataOf([post({ state, version_id: 'v1' })]), 'youtube').canPost, true, state);
  }
});

test('the screen blocks on the same states as the server', () => {
  const server = readFileSync(new URL('../src/publishing/post-check.js', import.meta.url), 'utf8').match(/const ON_PLATFORM = "([^"]+)"/)[1];
  assert.deepEqual([...server.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), [...ON_PLATFORM_STATES].sort());
});

test('the screen’s data carries the states', () => {
  const data = dataOf([post({ state: 'held_for_review' })], { approvals: [revoked('cover changed after approval')] });
  assert.equal(data.states[0].word, 'Approval needed again');
});

test('a video already posted everywhere has its states and no post button', () => {
  const posts = ['instagram', 'youtube', 'facebook'].map((platform) => post({ platform }));
  const data = dataOf(posts);
  const rows = platformRows(data.rowsInput);
  assert.equal(postingDone(rows, data.states), true);
  const action = mainAction({ rows, choice: 'now', tz: TZ, now: NOW, approvalId: data.approvalId });
  const markup = String(headView({ line: 'x', action, done: true }));
  assert.ok(!markup.includes('post-go'));
  assert.match(markup, /Your posts are below\./);
  assert.match(markup, /id="post-done"/); // the "what happened" message still has its place
});

test('the post button stays while a platform can still take the video, or when there is no post yet', () => {
  const data = dataOf([post({ platform: 'youtube' })]);
  assert.equal(postingDone(platformRows(data.rowsInput), data.states), false);
  const none = dataOf([], { item: { id: 'cnt_1', title: 'T', current_version_id: 'v2', targetPlatforms: [] } });
  assert.equal(postingDone(platformRows(none.rowsInput), none.states), false);
});

test('a post that still needs him keeps the button, even when no platform can take the video now', () => {
  for (const state of ['failed', 'missed', 'cancelled', 'held_for_review']) {
    const states = statesOf([post({ state })], { currentApprovalId: null });
    assert.equal(postingDone([{ canPost: false }], states), false, state);
  }
  assert.equal(postingDone([{ canPost: false }], statesOf([post({ state: 'uploaded_private' })])), true);
});

test('a failed post on a platform that cannot take it says where the reason is, not "choose a time"', () => {
  const states = statesOf([post({ platform: 'facebook', state: 'failed' }), post({ platform: 'youtube', state: 'failed' })]);
  const rows = [{ key: 'youtube', canPost: true, fix: null }, { key: 'facebook', canPost: false, fix: 'make' }];
  const lines = linesFor(states, rows).map((e) => [e.key, e.todo]);
  assert.deepEqual(lines, [['youtube', 'Press Try again to send it now.'], ['facebook', 'It did not go out. Why it is off is shown under Where, below.']]);
  const held = statesOf([post({ state: 'held_for_review' })], { currentApprovalId: null });
  assert.equal(linesFor(held, [{ key: 'youtube', canPost: false, fix: null }])[0].todo, held[0].todo);
});

test('a Facebook version that can still be made keeps the screen open', () => {
  const states = statesOf([post()]);
  assert.equal(postingDone([{ canPost: false, fix: 'make' }], states), false);
  assert.equal(postingDone([{ canPost: false, fix: 'review' }], states), false);
  assert.equal(postingDone([{ canPost: false, fix: null }], states), true);
});

test('cover and caption editing go only when every post is already on its platform', () => {
  const none = [{ canPost: false, fix: null }];
  for (const state of ['published', 'uploaded_private', 'uploaded_unlisted', 'processing_remote']) assert.equal(settled(none, statesOf([post({ state })])), true, state);
  // A queued post can still be changed, as before.
  assert.equal(settled(none, statesOf([post({ state: 'scheduled' })])), false);
  assert.equal(settled(none, statesOf([post(), post({ platform: 'instagram', state: 'pending' })])), false);
  assert.equal(settled([{ canPost: true, fix: null }], statesOf([post()])), false);
});

test('a posted video in My videos opens the Post screen; one being made does not', () => {
  const videos = buildVideos({ items: [{ id: 'cnt_done', title: 'Done', state: 'published' }, { id: 'cnt_work', title: 'Work', state: 'scripted' }], jobs: [{ id: 'j', type: 'content.render', status: 'running', payload: { contentId: 'cnt_work' } }] });
  const markup = ['posted', 'making'].map((tab) => String(pageView(videosPage(videos, { tab })))).join('');
  assert.match(markup, /<a class="vl" href="#\/post\/cnt_done">/);
  assert.ok(!markup.includes('#/post/cnt_work'));
});

// ---------- UI3 D1c: a sentence that names a place is a link to it ----------

const linkedPanel = (entries) => String(statesView(entries, { contentId: 'c1', state: {}, phone: false, limited: [], canExport: false, tz: TZ }));

test('held, approve-first and unknown sentences link to this video in Review', () => {
  const rows = [
    statesOf([post({ state: 'held_for_review' })], { approvals: [revoked('cover changed after approval')], currentApprovalId: null, itemState: 'review_required' }),
    statesOf([post({ state: 'failed' })], { currentApprovalId: null, itemState: 'review_required' }),
    statesOf([post({ state: 'something_new' })], { itemState: 'review_required' }),
  ];
  for (const entries of rows) assert.match(linkedPanel(entries), /<a class="tlink" href="#\/review\/c1">Check<\/a>/);
});

test('the paused sentence links to Stop and pause', () => {
  assert.match(linkedPanel(statesOf([post({ state: 'scheduled' })], { paused: true })), /<a class="tlink" href="#\/settings\/safety">Settings, under Stop and pause<\/a>/);
});

test('the reason under the post button links to Review when there is no OK', () => {
  const action = mainAction({ rows: [{ key: 'youtube', on: true, canPost: true }], tz: TZ, approvalId: null });
  assert.match(String(goView({ line: '', action, id: 'c1' })), /Approve it in <a class="tlink" href="#\/review\/c1">Check<\/a> first\./);
});

test('each entry says which post it is about', () => {
  assert.equal(one(post({ id: 'p7', state: 'missed' })).postId, 'p7');
});

test('no sentence of the Post screen sends him to the video page', () => {
  const all = JSON.stringify([STRINGS.post, STRINGS.postStates, STRINGS.review.fbCut]);
  assert.doesNotMatch(all, /video page/i);
});

test('the Review link is only there while the video waits for his OK; else the line says what has to happen first', () => {
  const rows = (itemState) => [
    statesOf([post({ state: 'held_for_review' })], { approvals: [revoked('cover changed after approval')], currentApprovalId: null, itemState }),
    statesOf([post({ state: 'failed' })], { currentApprovalId: null, itemState }),
    statesOf([post({ state: 'scheduled' })], { approvals: [revoked('cover changed after approval')], currentApprovalId: null, itemState }),
    statesOf([post({ state: 'something_new' })], { itemState }),
  ];
  for (const itemState of ['scripted', 'rendered', 'failed', 'expired', 'scheduled', '']) {
    for (const entries of rows(itemState)) assert.doesNotMatch(linkedPanel(entries), /#\/review|\bReview\b/, `${itemState}: ${entries[0].todo}`);
  }
  assert.deepEqual(rows('scripted').map(([e]) => e.todo), [
    'The cover changed after your approval. The video has to be made and checked first. Then it can be approved.',
    'It did not go out. The video has to be made and checked first. Then it can be approved.',
    'It will not go out until you approve the video again. The video has to be made and checked first. Then it can be approved.',
    'The app does not know what happened. Look at YouTube.',
  ]);
  assert.match(rows('rendered')[0][0].todo, /Its checks have to finish first\./);
});

test('the reason under the post button links to Review only while the video waits for his OK', () => {
  for (const state of ['scripted', 'rendered', 'failed', 'expired', 'approved', 'published', '']) {
    const reason = reasonNoOk(detailOf({ state }));
    assert.ok(reason.startsWith('This version has no OK yet. '), state);
    assert.doesNotMatch(String(goView({ line: '', action: { disabled: true, reason, label: 'x' }, id: 'c1' })), /#\/review|\bReview\b/, state);
  }
  assert.equal(reasonNoOk(detailOf({ state: 'rendered' })), 'This version has no OK yet. Its checks have to finish first. Then it can be approved.');
});

test('only the whole word Review becomes a link', () => {
  for (const text of ['Reviewed by you.', 'Two Reviews are open.', 'PreReview']) assert.doesNotMatch(String(pointed(text, 'c1')), /<a /, text);
  assert.equal(String(pointed('Reviewed. Open Review to see.', 'c1')), 'Reviewed. Open <a class="tlink" href="#/review/c1">Review</a> to see.');
  // "Check" is the screen only after "in", "to" or "Open"; as a verb it is not linked
  assert.doesNotMatch(String(pointed('Check the platform before you try again.', 'c1')), /<a /);
  assert.equal(String(pointed('Check it. Then approve it in Check.', 'c1')), 'Check it. Then approve it in <a class="tlink" href="#/review/c1">Check</a>.');
});

test('a post that did not go out never promises to be sent now while publishing is paused or set to Export only', () => {
  for (const state of ['failed', 'missed']) {
    const paused = one(post({ state }), { itemState: 'approved', paused: true });
    assert.equal(paused.todo, 'Publishing is paused. A post you send now waits until publishing is turned back on in Settings, under Stop and pause.', state);
    assert.ok([paused.act.primary, paused.act.secondary].some((a) => a?.kind === 'tryAgain'), 'he may still press it');
    const only = one(post({ state }), { itemState: 'approved', exportOnly: true });
    assert.equal(only.todo, 'Publishing is set to Export only, so it will not go out from the app.', state);
    assert.deepEqual([only.act.primary, only.act.secondary], [null, null], 'a button that sends nothing is not offered');
    assert.deepEqual(only.act.more, one(post({ state }), { itemState: 'approved' }).act.more, 'I posted it myself stays');
  }
});

test('a failed post with a known cause still says that publishing is paused, or that the app only exports now', () => {
  const failed = post({ state: 'failed', last_error: 'Network error calling graph.facebook.com' });
  const paused = one(failed, { itemState: 'approved', paused: true });
  assert.match(paused.why.help, /Check the internet/);
  assert.match(paused.todo, /^Publishing is paused\./);
  const only = one(failed, { itemState: 'approved', exportOnly: true });
  assert.equal(only.todo, 'Publishing is set to Export only, so it will not go out from the app.');
  assert.equal(only.why.help, '', 'no "try again" where no button does it');
  const signIn = one(post({ state: 'failed', last_error: 'YouTube access expired' }), { itemState: 'approved', exportOnly: true });
  assert.match(signIn.why.help, /Connect again in Settings/, 'its button is there');
});
