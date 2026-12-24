// UI3 D1a: what a post can do after Post, per state. Pure models only (no DOM, no network): the state-to-action table, the time check,
// the folder name, and the phone rule read from the server's own list (src/web/phone.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { postStates, linesFor } from '../public/v5/features/post/states.model.js';
import { actionsOf, exportOffered, findAction, changeTimeCheck, timeDefaults, folderOf, afterWhy, PHONE_LIMITED } from '../public/v5/features/post/after-post.model.js';
import { afterApi } from '../public/v5/features/post/after-post.api.js';
import { afterPost } from '../public/v5/strings/en.after-post.js';
import { POST_STATES } from '../src/publishing/post-states.js';
import { phoneBlocked } from '../src/web/phone.js';
import { TZ, NOW } from './v5-after-post-standin.mjs';

const post = (over = {}) => ({ id: 'p1', platform: 'youtube', state: 'published', version_id: 'v2', approval_id: 'a1', scheduled_at: '2026-12-10T11:00:00Z', ...over });
const OK = Object.freeze({ id: 'a1', revoked_at: null, revoked_reason: null });
const revoked = { id: 'a1', revoked_at: '2026-12-07T00:00:00Z', revoked_reason: 'cover changed after approval' };
const one = (row, over = {}) => postStates({ posts: [row], approvals: [OK], versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW, ...over })[0];
/** { primary, secondary, export } kinds of the entry for this row. */
const acts = (row, over) => { const a = one(row, over).act; return { primary: a.primary?.kind ?? null, secondary: a.secondary?.kind ?? null, export: a.exportToo }; };
const NONE = Object.freeze({ primary: null, secondary: null, export: false });

test('the state-to-action table: one primary action per case, and the second one only where the server allows it', () => {
  const taken = { approvals: [revoked], currentApprovalId: null };
  const taken2 = { approvals: [revoked], currentApprovalId: 'a2' };
  const table = [
    ['scheduled', post({ state: 'scheduled' }), {}, { primary: 'changeTime', secondary: null, export: false }],
    ['scheduled, its time has passed', post({ state: 'scheduled', scheduled_at: '2026-12-07T03:00:00Z' }), {}, NONE],
    ['scheduled, publishing paused', post({ state: 'scheduled' }), { paused: true }, { ...NONE, export: true }],
    ['scheduled, export only', post({ state: 'scheduled' }), { exportOnly: true }, { ...NONE, export: true }],
    ['scheduled, approval taken back (stuck)', post({ state: 'scheduled' }), taken, NONE],
    ['scheduled, approved again (stuckApproved)', post({ state: 'scheduled' }), taken2, { primary: 'cancelPost', secondary: null, export: true }],
    ['pending', post({ state: 'pending' }), {}, NONE],
    ['pending, approved again', post({ state: 'pending' }), taken2, { primary: 'cancelPost', secondary: null, export: true }],
    ['held_for_review', post({ state: 'held_for_review' }), taken, NONE],
    ['held_for_review, approved again', post({ state: 'held_for_review' }), { approvals: [revoked, { id: 'a2', revoked_at: null }], currentApprovalId: 'a2' }, { ...NONE, export: true }],
    ['failed', post({ state: 'failed' }), {}, { primary: 'tryAgain', secondary: null, export: true }],
    ['failed with an older approval', post({ state: 'failed', approval_id: 'a0' }), {}, { ...NONE, export: true }],
    ['failed, no approval to post with', post({ state: 'failed' }), { currentApprovalId: null, itemState: 'review_required' }, NONE],
    ['missed', post({ state: 'missed' }), {}, { primary: 'chooseTime', secondary: 'tryAgain', export: true }],
    ['missed with an older approval', post({ state: 'missed', approval_id: 'a0' }), {}, { ...NONE, export: true }],
    ['cancelled', post({ state: 'cancelled' }), {}, { ...NONE, export: true }],
    ['needs_reconciliation, he must look (look)', post({ state: 'needs_reconciliation', needsManualCheck: true }), {}, { primary: 'postedMyself', secondary: 'sendAgain', export: true }],
    ['needs_reconciliation, Retry refused (lookBlocked)', post({ state: 'needs_reconciliation', needsManualCheck: true, retryBlocked: true }), {}, { primary: 'postedMyself', secondary: 'notMine', export: true }],
    ['needs_reconciliation, the app is checking it', post({ state: 'needs_reconciliation', needsManualCheck: true, checking: true }), {}, { primary: 'postedMyself', secondary: null, export: true }],
    ['needs_reconciliation, the app can tell', post({ state: 'needs_reconciliation' }), {}, NONE],
    ['uploading', post({ state: 'uploading' }), {}, NONE],
    ['processing_remote', post({ state: 'processing_remote' }), {}, NONE],
    ['scheduled_remote', post({ state: 'scheduled_remote' }), {}, NONE],
    ['published', post({ state: 'published' }), {}, NONE],
    ['uploaded_private', post({ state: 'uploaded_private' }), {}, NONE],
    ['uploaded_unlisted', post({ state: 'uploaded_unlisted' }), {}, NONE],
    ['a state the app does not know', post({ state: 'something_new' }), {}, NONE],
  ];
  for (const [name, row, over, want] of table) assert.deepEqual(acts(row, over), want, name);
  const covered = new Set(table.map(([, row]) => row.state));
  for (const s of POST_STATES) assert.ok(covered.has(s), `${s} is in the table`);
});

test('a video that is cancelled, rejected or already published offers no send action and no export', () => {
  for (const [itemState, over] of [['cancelled', { currentApprovalId: null }], ['rejected', { currentApprovalId: null }], ['published', { currentApprovalId: null }]]) {
    for (const state of ['scheduled', 'failed', 'missed', 'cancelled', 'held_for_review']) {
      assert.deepEqual(acts(post({ state }), { itemState, ...over }), NONE, `${itemState} ${state}`);
    }
  }
});

test('every action names the post and the platform it acts on', () => {
  const e = one(post({ id: 'px', platform: 'instagram', state: 'missed', scheduled_at: '2026-12-07T03:00:00Z' }));
  assert.deepEqual({ ...e.act.primary }, { kind: 'chooseTime', postId: 'px', key: 'instagram', at: '2026-12-07T03:00:00Z' });
  assert.deepEqual({ ...e.act.secondary }, { kind: 'tryAgain', postId: 'px', key: 'instagram', at: '2026-12-07T03:00:00Z', ask: true });
  assert.equal(findAction([e], 'tryAgain', 'instagram'), e.act.secondary);
  assert.equal(findAction([e], 'tryAgain', 'youtube'), null);
  assert.equal(findAction([e], 'cancelPost', 'instagram'), e.act.more.find((a) => a.kind === 'cancelPost'), 'a missed post can also be cancelled');
  assert.equal(findAction([e], 'checkPlatform', 'instagram'), null);
});

test('an unknown state or an unknown case never gets an action, whatever else is true', () => {
  assert.deepEqual({ ...actionsOf({ state: 'nope', approval_id: 'a1', id: 'p' }, '', { currentApprovalId: 'a1' }) }, { primary: null, secondary: null, more: [], exportToo: false });
  assert.deepEqual({ ...actionsOf({ state: 'failed', approval_id: 'a1', id: 'p' }, 'surprise', { currentApprovalId: 'a1' }) }, { primary: null, secondary: null, more: [], exportToo: false });
  assert.deepEqual({ ...actionsOf(null, '', {}) }, { primary: null, secondary: null, more: [], exportToo: false });
});

test('entries and actions are frozen', () => {
  const e = one(post({ state: 'missed' }));
  assert.ok(Object.isFrozen(e) && Object.isFrozen(e.act) && Object.isFrozen(e.act.primary) && Object.isFrozen(e.act.secondary));
});

test('a post that cannot be sent now keeps no send action, but may still be exported', () => {
  const entries = postStates({ posts: [post({ state: 'failed' })], approvals: [OK], versionId: 'v2', currentApprovalId: 'a1', tz: TZ, now: NOW });
  const off = linesFor(entries, [{ key: 'youtube', canPost: false }]);
  assert.equal(off[0].act.primary, null);
  assert.equal(off[0].act.exportToo, true);
  const on = linesFor(entries, [{ key: 'youtube', canPost: true }]);
  assert.equal(on[0].act.primary.kind, 'tryAgain');
});

test('Export for a manual upload: only for an approved video that has a render and a post that did not go out by itself', () => {
  const failed = [one(post({ state: 'failed' }))];
  const base = { itemState: 'approved', approvalId: 'a1', renderId: 'r1', entries: failed };
  assert.equal(exportOffered(base), true);
  for (const itemState of ['approved', 'scheduled', 'failed', 'published']) assert.equal(exportOffered({ ...base, itemState }), true, itemState);
  for (const itemState of ['uploading', 'review_required', 'cancelled', 'rejected', '']) assert.equal(exportOffered({ ...base, itemState }), false, itemState);
  assert.equal(exportOffered({ ...base, approvalId: null }), false);
  assert.equal(exportOffered({ ...base, renderId: null }), false);
  assert.equal(exportOffered({ ...base, entries: [one(post({ state: 'scheduled' }))] }), false);
  assert.equal(exportOffered({ ...base, entries: [] }), true, 'before the first post there is no row, and Export is still offered');
  assert.equal(exportOffered({ ...base, entries: [], itemState: 'review_required' }), false);
});

test('the sentences that sent him to the video page now name the buttons that are here', () => {
  const todo = (row, over) => one(row, over).todo;
  assert.equal(todo(post({ state: 'needs_reconciliation', needsManualCheck: true })), 'Look at YouTube. If the video is there, press I posted it myself. If it is not, press Try again.');
  assert.equal(todo(post({ state: 'needs_reconciliation', needsManualCheck: true, retryBlocked: true })), 'Look at YouTube. If the video is there, press I posted it myself. If it is not, press Not on my account.');
  assert.equal(todo(post({ state: 'scheduled' }), { approvals: [revoked], currentApprovalId: 'a2' }), 'It will not go out like this. Press Cancel this post, then post it again.');
  assert.equal(todo(post({ state: 'scheduled' }), { approvals: [revoked], currentApprovalId: null, itemState: 'review_required' }), 'It will not go out until you approve the video again. Approve it in Review, then press Cancel this post and post it again.');
  const all = JSON.stringify(afterPost);
  assert.doesNotMatch(all, /video page|Publishing tools|Hinglish/i);
});

test('the Change time rules: a day and a time, not in the past, in the video\'s own time zone', () => {
  const check = (date, time, over = {}) => changeTimeCheck({ date, time, tz: TZ, now: NOW, posts: [], contentId: 'c1', ...over });
  assert.deepEqual({ ...check('', '18:30') }, { ok: false, message: afterPost.time.pick, field: 'date' });
  assert.deepEqual({ ...check('2026-12-09', '') }, { ok: false, message: afterPost.time.pick, field: 'time' });
  assert.deepEqual({ ...check('2026-13-45', '18:30') }, { ok: false, message: afterPost.time.pick, field: 'date' });
  assert.deepEqual({ ...check('2026-12-07', '09:59') }, { ok: false, message: afterPost.time.passed, field: 'date' }); // 10:00 now in India
  const ok = check('2026-12-07', '18:30');
  assert.equal(ok.ok, true);
  assert.deepEqual({ ...ok.body }, { date: '2026-12-07', time: '18:30' });
  assert.equal(ok.when, 'Today 6:30 pm');
  assert.equal(ok.nudge, false);
});

test('Change time warns, but does not stop, when another video goes out within 20 hours', () => {
  const near = [{ content_id: 'other', state: 'scheduled', scheduled_at: '2026-12-08T04:00:00Z', title: 'Another video' }];
  const own = [{ content_id: 'c1', state: 'scheduled', scheduled_at: '2026-12-08T04:00:00Z', title: 'This video' }];
  const check = (posts) => changeTimeCheck({ date: '2026-12-08', time: '10:00', tz: TZ, now: NOW, posts, contentId: 'c1' });
  assert.equal(check(near).ok, true);
  assert.equal(check(near).nudge, true);
  assert.equal(check(own).nudge, false);
  assert.equal(check([]).nudge, false);
});

test('Change time starts from the current time while it is ahead, and from a blank day once it has passed', () => {
  assert.deepEqual({ ...timeDefaults({ at: '2026-12-10T11:00:00Z', tz: TZ, now: NOW }) }, { date: '2026-12-10', time: '16:30' });
  assert.deepEqual({ ...timeDefaults({ at: '2026-12-07T03:00:00Z', tz: TZ, now: NOW }) }, { date: '', time: '08:30' });
  assert.deepEqual({ ...timeDefaults({ at: null, tz: TZ, now: NOW }) }, { date: '', time: '18:30' });
  assert.deepEqual({ ...timeDefaults({ at: 'junk', tz: TZ, now: NOW }) }, { date: '', time: '18:30' });
});

test('the export folder is shown by its last name only, never as a path or a link', () => {
  assert.equal(folderOf('D:\\synthetic\\exports\\2026-12-07_demo_v2'), '2026-12-07_demo_v2');
  assert.equal(folderOf('/srv/synthetic/exports/2026-12-07_demo_v2/'), '2026-12-07_demo_v2');
  assert.equal(folderOf('2026-12-07_demo_v2'), '2026-12-07_demo_v2');
  assert.equal(folderOf(''), '');
  assert.equal(folderOf(null), '');
  assert.equal(folderOf({ dir: 'x' }), '');
  assert.equal(folderOf('a/' + 'b'.repeat(300)).length, 80);
  assert.doesNotMatch(folderOf('C:\\a\\b/c\\d'), /[\\/:]/);
});

test('an error shown to him keeps the server\'s words but never a file path', () => {
  assert.equal(afterWhy(Object.assign(new Error('The approval behind these posts was revoked or replaced'), { hint: 'Approve the current version, then publish it again.' })),
    'The approval behind these posts was revoked or replaced. Approve the current version, then publish it again.');
  assert.equal(afterWhy(new Error('ENOENT: no such file, copyfile \'D:\\synthetic\\data\\render\\video.mp4\'')), 'ENOENT: no such file, copyfile a file');
  assert.equal(afterWhy(new Error('open /home/synthetic/exports/x.mp4 failed')), 'open a file failed');
  assert.equal(afterWhy(Object.assign(new Error('Failed to fetch'), { status: 0 })), afterPost.noAnswer);
  assert.equal(afterWhy(new Error('')), afterPost.noAnswer);
  assert.equal(afterWhy(null), afterPost.noAnswer);
});

test('the phone: the buttons mirror the server\'s own laptop-only list (src/web/phone.js), checked for every route the buttons use', () => {
  const sent = [];
  const api = async (method, path) => { sent.push([method, path]); return {}; };
  const calls = afterApi(api);
  const byKind = { changeTime: () => calls.reschedule('c1', { date: '2026-12-08', time: '18:30' }), chooseTime: () => calls.reschedule('c1', { date: '2026-12-08', time: '18:30' }),
    tryAgain: () => calls.retryPost('p1'), checkPlatform: () => calls.reconcilePost('p1'), sendAgain: () => calls.retryPost('p1'), postedMyself: () => calls.manualPost('c1', { platform: 'youtube', url: 'https://example.com/x' }),
    notMine: () => calls.cancelPost('p1', { notOnAccount: true }), cancelPost: () => calls.cancelPost('p1'), export: () => calls.exportPackage('c1') };
  const blocked = [];
  const seen = {};
  return Promise.all(Object.entries(byKind).map(async ([kind, run]) => {
    sent.length = 0;
    await run();
    seen[kind] = sent[0];
    if (phoneBlocked(sent[0][0], sent[0][1])) blocked.push(kind);
  })).then(() => {
    assert.deepEqual(blocked.sort(), [...PHONE_LIMITED].sort(), 'PHONE_LIMITED is exactly the kinds whose route the server refuses from a phone');
    assert.deepEqual(Object.keys(seen).sort(), ['cancelPost', 'changeTime', 'checkPlatform', 'chooseTime', 'export', 'notMine', 'postedMyself', 'sendAgain', 'tryAgain']);
  });
});

test('the screen\'s data carries the buttons and whether Export is offered, from the same answers as the states', async () => {
  const { fromDetail } = await import('../public/v5/features/post/post.data.js');
  const detail = { item: { id: 'c1', state: 'approved' }, version: { id: 'v2' }, render: { id: 'r1' },
    approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }],
    posts: [{ id: 'p1', platform: 'youtube', state: 'failed', version_id: 'v2', approval_id: 'a1', scheduled_at: '2026-12-07T03:00:00Z' }] };
  const data = fromDetail({ detail, settings: { publishing: { timezone: TZ } }, now: NOW });
  assert.equal(data.states[0].act.primary.kind, 'tryAgain');
  assert.equal(data.canExport, true);
  assert.equal(fromDetail({ detail: { ...detail, render: null }, settings: { publishing: { timezone: TZ } }, now: NOW }).canExport, false);
  assert.equal(fromDetail({ detail: { ...detail, item: { id: 'c1', state: 'review_required' } }, settings: { publishing: { timezone: TZ } }, now: NOW }).canExport, false);
});
