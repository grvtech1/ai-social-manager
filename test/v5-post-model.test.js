// App v5 P1A (PR 2): the Post screen's model. Pure: the platform rows (On/Off with a plain reason), the one main button built
// from the real state ("Schedule Instagram + YouTube · Thu 4:30 pm", "Post Instagram + YouTube now"), and the "what happened" chip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { platformRows, togglePlatform, whenLabel, mainAction, doneText, slotOnClick } from '../public/v5/features/post/post.model.js';

const TZ = 'Asia/Kolkata';
const MON_10AM = Date.parse('2026-12-07T04:30:00Z'); // Mon 7 Dec 2026, 10:00 in India
const THU_SLOT = Object.freeze({ date: '2026-12-10', time: '16:30' });
const CONNECTED = Object.freeze({ instagram: { status: 'connected' }, youtube: { status: 'connected' }, facebook: { status: 'connected' } });
const PKG = Object.freeze({ platforms: { youtube: { title: 'Gemini ab aapka kaam khud karega' }, instagram: { caption: 'Gemini ka naya Tasks', hashtags: ['#gemini'], isAiGenerated: true } } });
const base = (over = {}) => ({ targets: ['youtube', 'instagram'], enabled: ['youtube', 'instagram', 'facebook'], accounts: CONNECTED, media: { durationS: 48, fbReady: false, fbNeedsReview: false }, posts: [], pkg: PKG, ...over });
const rowOf = (rows, key) => rows.find((r) => r.key === key);

// ---- platform rows ----

test('three rows in a fixed order, each On when it can post, with a short note', () => {
  const rows = platformRows(base());
  assert.deepEqual(rows.map((r) => r.key), ['instagram', 'youtube', 'facebook']);
  assert.deepEqual(rows.map((r) => r.name), ['Instagram Reel', 'YouTube Short', 'Facebook Reel']);
  assert.ok(rows.every((r) => r.canPost && r.on && r.reason === ''));
  assert.equal(rowOf(rows, 'instagram').note, 'Marked as made with AI');
  assert.equal(rowOf(rows, 'youtube').note, 'Title: 32 of 100 letters');
  assert.equal(rowOf(rows, 'facebook').note, 'Uses the Instagram caption');
  assert.ok(Object.isFrozen(rows) && rows.every(Object.isFrozen));
});

test('Facebook is Off with a plain reason when it is not connected', () => {
  const rows = platformRows(base({ accounts: { ...CONNECTED, facebook: { status: 'disconnected' } } }));
  const fb = rowOf(rows, 'facebook');
  assert.equal(fb.on, false);
  assert.equal(fb.canPost, false);
  assert.equal(fb.reason, 'Facebook is not connected. Connect your Page in Settings, under Accounts.');
  assert.equal(fb.fix, null);
  assert.equal(rowOf(rows, 'instagram').on, true, 'the others stay On');
});

test('Facebook is Off for a video over 90 s with no Facebook version: the fix is "make"', () => {
  const fb = rowOf(platformRows(base({ media: { durationS: 132.4, fbReady: false, fbNeedsReview: false } })), 'facebook');
  assert.equal(fb.on, false);
  assert.equal(fb.canPost, false);
  assert.match(fb.reason, /132 s/);
  assert.match(fb.reason, /90 s/);
  assert.equal(fb.fix, 'make');
});

test('a Facebook version that is made but not confirmed: Off, fix "review"; confirmed: On', () => {
  const waiting = rowOf(platformRows(base({ media: { durationS: 132, fbReady: true, fbNeedsReview: true } })), 'facebook');
  assert.equal(waiting.canPost, false);
  assert.equal(waiting.fix, 'review');
  const ok = rowOf(platformRows(base({ media: { durationS: 132, fbReady: true, fbNeedsReview: false } })), 'facebook');
  assert.equal(ok.canPost, true);
  assert.equal(ok.on, true);
});

test('not connected wins over the 90 s rule (connect first)', () => {
  const fb = rowOf(platformRows(base({ accounts: { ...CONNECTED, facebook: { status: 'disconnected' } }, media: { durationS: 130 } })), 'facebook');
  assert.match(fb.reason, /not connected/);
  assert.equal(fb.fix, null);
});

test('a platform switched off in Settings, or not chosen for the video, is Off with the reason', () => {
  const rows = platformRows(base({ enabled: ['instagram', 'facebook'] }));
  assert.equal(rowOf(rows, 'youtube').canPost, false);
  assert.equal(rowOf(rows, 'youtube').reason, 'Switched off for this video. Turn it on in Settings, under Publishing rules.');
  // Facebook is offered with Instagram (the server's publishablePlatforms rule); with only YouTube it is not
  const ytOnly = platformRows(base({ targets: ['youtube'] }));
  assert.equal(rowOf(ytOnly, 'facebook').canPost, false);
  assert.equal(rowOf(ytOnly, 'instagram').canPost, false);
});

test('Instagram or YouTube not connected, and a platform already posted or scheduled, are Off with the reason', () => {
  const rows = platformRows(base({
    accounts: { ...CONNECTED, youtube: { status: 'expired' } },
    posts: [{ platform: 'instagram', state: 'published' }, { platform: 'facebook', state: 'scheduled' }],
  }));
  assert.equal(rowOf(rows, 'youtube').reason, 'YouTube is not connected. Connect it in Settings, under Accounts.');
  assert.equal(rowOf(rows, 'instagram').reason, 'Already posted on Instagram.');
  assert.equal(rowOf(rows, 'facebook').reason, 'Already scheduled on Facebook.');
  assert.ok(rows.every((r) => !r.on));
});

test('a failed or cancelled earlier post does not block a new one', () => {
  const rows = platformRows(base({ posts: [{ platform: 'instagram', state: 'failed' }, { platform: 'youtube', state: 'cancelled' }] }));
  assert.equal(rowOf(rows, 'instagram').canPost, true);
  assert.equal(rowOf(rows, 'youtube').canPost, true);
});

test('without the package the notes are plain, never invented numbers', () => {
  const rows = platformRows(base({ pkg: null }));
  assert.equal(rowOf(rows, 'instagram').note, 'Goes out as a Reel');
  assert.equal(rowOf(rows, 'youtube').note, 'Goes out as a Short');
});

test('togglePlatform flips one row that can post, returns new rows and leaves the old ones alone', () => {
  const rows = platformRows(base());
  const next = togglePlatform(rows, 'youtube');
  assert.equal(rowOf(next, 'youtube').on, false);
  assert.equal(rowOf(rows, 'youtube').on, true, 'not mutated');
  assert.notEqual(next, rows);
  const blocked = platformRows(base({ accounts: { ...CONNECTED, facebook: { status: 'disconnected' } } }));
  assert.equal(rowOf(togglePlatform(blocked, 'facebook'), 'facebook').on, false, 'a row that cannot post stays Off');
});

// ---- the day and time words ----

test('whenLabel: Today / Tomorrow / weekday within the week / weekday + date later, 24 h clock', () => {
  assert.equal(whenLabel(THU_SLOT, { now: MON_10AM, tz: TZ }), 'Thu 4:30 pm');
  assert.equal(whenLabel({ date: '2026-12-07', time: '18:00' }, { now: MON_10AM, tz: TZ }), 'Today 6:00 pm');
  assert.equal(whenLabel({ date: '2026-12-08', time: '09:05' }, { now: MON_10AM, tz: TZ }), 'Tomorrow 9:05 am');
  assert.equal(whenLabel({ date: '2026-12-17', time: '16:30' }, { now: MON_10AM, tz: TZ }), 'Thu 17 Dec 4:30 pm');
  assert.equal(whenLabel({ date: '', time: '' }, { now: MON_10AM, tz: TZ }), '');
});

// ---- the main button ----

const on = (keys) => platformRows(base()).map((r) => ({ ...r, on: keys.includes(r.key) }));

test('the main button for the slot: "Schedule Instagram + YouTube · Thu 4:30 pm", and the request it sends', () => {
  const a = mainAction({ rows: on(['instagram', 'youtube']), choice: 'slot', slot: THU_SLOT, tz: TZ, now: MON_10AM, approvalId: 'apr_1' });
  assert.equal(a.label, 'Schedule Instagram + YouTube · Thu 4:30 pm');
  assert.equal(a.disabled, false);
  assert.equal(a.reason, '');
  assert.equal(a.mode, 'scheduled');
  assert.deepEqual(a.body, { platforms: ['instagram', 'youtube'], date: '2026-12-10', time: '16:30', expectedApprovalId: 'apr_1' });
});

test('the main button for Now: "Post Instagram + YouTube now", no date in the request', () => {
  const a = mainAction({ rows: on(['instagram', 'youtube']), choice: 'now', slot: THU_SLOT, tz: TZ, now: MON_10AM, approvalId: 'apr_1' });
  assert.equal(a.label, 'Post Instagram + YouTube now');
  assert.equal(a.mode, 'now');
  assert.deepEqual(a.body, { platforms: ['instagram', 'youtube'], expectedApprovalId: 'apr_1' });
});

test('one platform, three platforms, and a picked time', () => {
  assert.equal(mainAction({ rows: on(['youtube']), choice: 'now', tz: TZ, now: MON_10AM, approvalId: 'a' }).label, 'Post YouTube now');
  assert.equal(mainAction({ rows: on(['facebook', 'youtube', 'instagram']), choice: 'now', tz: TZ, now: MON_10AM, approvalId: 'a' }).label, 'Post Instagram + YouTube + Facebook now');
  const picked = mainAction({ rows: on(['instagram']), choice: 'pick', picked: { date: '2026-12-08', time: '09:05' }, tz: TZ, now: MON_10AM, approvalId: 'a' });
  assert.equal(picked.label, 'Schedule Instagram · Tomorrow 9:05 am');
  assert.deepEqual(picked.body, { platforms: ['instagram'], date: '2026-12-08', time: '09:05', expectedApprovalId: 'a' });
});

test('no platform On: the button is off and says what to do', () => {
  const a = mainAction({ rows: on([]), choice: 'slot', slot: THU_SLOT, tz: TZ, now: MON_10AM, approvalId: 'a' });
  assert.equal(a.disabled, true);
  assert.equal(a.label, 'Choose where to post');
  assert.equal(a.reason, 'Turn on at least one platform.');
  assert.equal(a.body, null);
});

test('no OK for this version: the button is off and says why', () => {
  const a = mainAction({ rows: on(['instagram']), choice: 'now', tz: TZ, now: MON_10AM, approvalId: null });
  assert.equal(a.disabled, true);
  assert.equal(a.label, 'Post Instagram now');
  assert.equal(a.reason, 'This version has no OK yet. Approve it in Review first.');
  assert.equal(a.body, null);
});

test('a picked time that is missing or past: off, with the reason', () => {
  const none = mainAction({ rows: on(['instagram']), choice: 'pick', picked: { date: '', time: '' }, tz: TZ, now: MON_10AM, approvalId: 'a' });
  assert.equal(none.disabled, true);
  assert.equal(none.label, 'Schedule Instagram');
  assert.equal(none.reason, 'Pick a day and time.');
  const past = mainAction({ rows: on(['instagram']), choice: 'pick', picked: { date: '2026-12-06', time: '10:00' }, tz: TZ, now: MON_10AM, approvalId: 'a' });
  assert.equal(past.disabled, true);
  assert.equal(past.reason, 'Pick a time in the future.');
  const gone = mainAction({ rows: on(['instagram']), choice: 'slot', slot: { date: '2026-12-07', time: '09:00' }, tz: TZ, now: MON_10AM, approvalId: 'a' });
  assert.equal(gone.disabled, true);
  assert.equal(gone.reason, 'That time has passed. Pick another time.');
});

test('an unsaved caption edit: the button is off and says to save or cancel it first (else publish would drop the edit)', () => {
  const a = mainAction({ rows: on(['instagram', 'youtube']), choice: 'slot', slot: THU_SLOT, tz: TZ, now: MON_10AM, approvalId: 'apr_1', captionDirty: true });
  assert.equal(a.disabled, true);
  assert.equal(a.label, 'Schedule Instagram + YouTube · Thu 4:30 pm');
  assert.equal(a.reason, 'Save or cancel the caption first.');
  assert.equal(a.body, null);
  assert.equal(mainAction({ rows: on(['instagram']), choice: 'now', tz: TZ, now: MON_10AM, approvalId: 'a', captionDirty: false }).disabled, false);
});

test('slotOnClick (the clock is passed in): the slot still ahead sends; a passed slot offers the next free one; none = pick a time', () => {
  const THU_5PM = Date.parse('2026-12-10T11:30:00Z'); // Thu 10 Dec, 17:00 in India: the 16:30 slot has passed
  assert.deepEqual(slotOnClick({ choice: 'slot', slot: THU_SLOT, fresh: THU_SLOT, tz: TZ, now: MON_10AM }), { step: 'send' });
  assert.deepEqual(slotOnClick({ choice: 'now', slot: THU_SLOT, fresh: null, tz: TZ, now: THU_5PM }), { step: 'send' }, 'only the slot choice can pass');
  const fresh = Object.freeze({ date: '2026-12-11', time: '16:30', ms: Date.parse('2026-12-11T11:00:00Z'), planned: false });
  assert.deepEqual(slotOnClick({ choice: 'slot', slot: THU_SLOT, fresh, tz: TZ, now: THU_5PM }),
    { step: 'refresh', slot: fresh, note: 'That time has passed. The next free slot is Tomorrow 4:30 pm. Press the button again to confirm.' });
  assert.deepEqual(slotOnClick({ choice: 'slot', slot: THU_SLOT, fresh: { date: '', time: '', ms: NaN, planned: false }, tz: TZ, now: THU_5PM }),
    { step: 'pick', note: 'That time has passed. Pick another time.' });
});

test('a row that cannot post never goes into the request even if marked on', () => {
  const rows = platformRows(base({ accounts: { ...CONNECTED, facebook: { status: 'disconnected' } } })).map((r) => ({ ...r, on: true }));
  const a = mainAction({ rows, choice: 'now', tz: TZ, now: MON_10AM, approvalId: 'a' });
  assert.deepEqual(a.body.platforms, ['instagram', 'youtube']);
  assert.equal(a.label, 'Post Instagram + YouTube now');
});

// ---- what happened ----

test('doneText says what happened, in full platform names', () => {
  assert.equal(doneText({ platforms: ['instagram', 'youtube'], mode: 'scheduled', when: 'Thu 4:30 pm' }), 'Scheduled for Instagram and YouTube · Thu 4:30 pm');
  assert.equal(doneText({ platforms: ['instagram', 'youtube', 'facebook'], mode: 'now' }), 'Posting now on Instagram, YouTube, and Facebook');
  assert.equal(doneText({ platforms: ['youtube'], mode: 'scheduled', when: 'Today 6:00 pm' }), 'Scheduled for YouTube · Today 6:00 pm');
});
