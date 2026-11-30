// R4-V2 P4-B3: the publish sheet (public/v2/shared/publish-sheet.js).
// Part A runs anywhere (node + the fake DOM of v2-fake-dom.mjs, dependency-free): default = next free slot label, Now label, Facebook over 90 s
// blocked, no platform -> reason + focus, past date -> focus pub-date, double click, stale slot, errors. Part B (names start with "browser:")
// draws the real sheet with the real stylesheet in Chrome; it runs only in the integration worktree (the merge captain), never on the builder PC:
//   Part A only (no browser):  ASM_SKIP_BROWSER=1 node --test --test-timeout=8000 test/v2-publish-sheet-browser.test.js
//   Everything:   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-publish-sheet-browser.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shellDocument, FakeEvent, press } from './v2-fake-dom.mjs';
import * as S from '../public/v2/shared/publish-sheet.js';
import { createDialog, dialogsOpen } from '../public/v2/ui/pp-dialog.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-11-06T04:00:00.000Z'); // 9:30 AM in India; the usual time is 6:30 PM
const SETTINGS = { publishing: { platforms: ['youtube', 'instagram', 'facebook'], postTimes: { youtube: '18:30' }, timezone: TZ } };
const CONNECTED = { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } };
const VIDEO = { id: 'v1', title: 'Stop repeating yourself to AI', targetPlatforms: ['youtube', 'instagram'], plannedAt: null, durationS: 58, fbReady: false, fbNeedsReview: false };
const tick = () => new Promise((r) => setImmediate(r));
/** A request the test settles by hand: hold.resolve() or hold.reject(error). */
const deferred = () => { const d = {}; d.promise = new Promise((res, rej) => { d.resolve = res; d.reject = rej; }); return d; };

// ---------- A1: pure rules ----------
test('platformChoices: targets plus the Facebook Page that follows Instagram, only the enabled ones, all ticked', () => {
  const list = S.platformChoices({ video: VIDEO, enabled: ['youtube', 'instagram', 'facebook'], accounts: CONNECTED });
  assert.deepEqual(list.map((p) => [p.key, p.checked, p.disabled]), [['youtube', true, false], ['instagram', true, false], ['facebook', true, false]]);
  assert.deepEqual(S.platformChoices({ video: VIDEO, enabled: ['youtube'], accounts: null }).map((p) => p.key), ['youtube']);
  assert.deepEqual(S.platformChoices({ video: { ...VIDEO, targetPlatforms: ['youtube'] }, enabled: ['youtube', 'facebook'], accounts: null }).map((p) => p.key), ['youtube'], 'no Instagram target: no Facebook offer');
  assert.deepEqual(S.platformChoices({ video: { ...VIDEO, targetPlatforms: [] }, enabled: ['youtube', 'instagram'], accounts: null }).map((p) => p.key), ['youtube', 'instagram'], 'a video that never chose goes to YouTube and Instagram');
});

test('platformChoices: Facebook over 90 s is blocked with the reason until the 90 s version is confirmed', () => {
  const long = { ...VIDEO, durationS: 136 };
  const fb = (extra) => S.platformChoices({ video: { ...long, ...extra }, enabled: ['youtube', 'instagram', 'facebook'], accounts: CONNECTED }).find((p) => p.key === 'facebook');
  assert.deepEqual([fb({}).disabled, fb({}).checked, fb({}).fix], [true, false, 'make']);
  assert.match(fb({}).reason, /136 s\. Facebook Reels can be 90 s at most/);
  assert.deepEqual([fb({ fbReady: true, fbNeedsReview: true }).disabled, fb({ fbReady: true, fbNeedsReview: true }).fix], [true, 'review']);
  assert.equal(fb({ fbReady: true, fbNeedsReview: false }).disabled, false);
  assert.equal(S.platformChoices({ video: { ...VIDEO, durationS: 90 }, enabled: ['facebook', 'instagram'], accounts: null }).find((p) => p.key === 'facebook').disabled, false, '90 s exactly is fine');
});

test('platformChoices: a platform that is not connected is off with a reason, when the accounts are known', () => {
  const list = S.platformChoices({ video: VIDEO, enabled: ['youtube', 'instagram', 'facebook'], accounts: { ...CONNECTED, instagram: { status: 'expired' } } });
  const ig = list.find((p) => p.key === 'instagram');
  assert.deepEqual([ig.disabled, ig.checked], [true, false]);
  assert.match(ig.reason, /not connected/i);
  assert.equal(list.find((p) => p.key === 'youtube').disabled, false);
});

test('submitDecision: send, refresh, or an error that names the field', () => {
  const slot = { date: '2026-11-06', time: '18:30' };
  const base = { choice: 'slot', slot, fresh: slot, picked: { date: '', time: '' }, platforms: ['youtube'], tz: TZ, now: NOW };
  const ok = S.submitDecision(base);
  assert.deepEqual([ok.kind, ok.mode, ok.body], ['send', 'scheduled', { platforms: ['youtube'], date: '2026-11-06', time: '18:30' }]);
  const now = S.submitDecision({ ...base, choice: 'now' });
  assert.deepEqual([now.kind, now.mode, now.body], ['send', 'now', { platforms: ['youtube'] }], 'Now sends no date and no time');
  assert.deepEqual(S.submitDecision({ ...base, platforms: [] }), { kind: 'error', message: 'Pick at least one platform.', field: 'pf' });
  assert.deepEqual(S.submitDecision({ ...base, choice: 'pick', picked: { date: '2026-11-05', time: '18:30' } }), { kind: 'error', message: 'Pick a time in the future.', field: 'date' });
  assert.deepEqual(S.submitDecision({ ...base, choice: 'pick', picked: { date: '2026-11-08', time: '' } }), { kind: 'error', message: 'Pick a day and time.', field: 'time' });
  assert.deepEqual(S.submitDecision({ ...base, choice: 'pick', picked: { date: '', time: '' } }), { kind: 'error', message: 'Pick a day and time.', field: 'date' });
  const late = NOW + 10 * 3_600_000; // 7:30 PM in India: the 6:30 PM slot has passed
  const stale = S.submitDecision({ ...base, now: late, fresh: { date: '2026-11-07', time: '18:30' } });
  assert.deepEqual([stale.kind, stale.fresh], ['refresh', { date: '2026-11-07', time: '18:30' }]);
  assert.equal(S.submitDecision({ ...base, now: NOW + 6 * 3_600_000 }).kind, 'send', 'at 3:30 PM the 6:30 PM slot is still ahead');
  const none = S.submitDecision({ ...base, now: late, fresh: { date: '', time: '' } });
  assert.deepEqual([none.kind, none.field, none.switchToPick], ['error', 'date', true], 'no fresh slot: switch to Pick a time and ask');
});

test('sheetLabels: the slot text, the planned time, the Now line and the button that names the result', () => {
  const slot = { date: '2026-11-06', time: '18:30', planned: false };
  assert.equal(S.sheetLabels({ slot, tz: TZ, now: NOW }).slotText, 'Today, 6:30 PM');
  assert.equal(S.sheetLabels({ slot: { ...slot, planned: true }, tz: TZ, now: NOW }).slotText, 'Your planned time: today, 6:30 PM');
  assert.equal(S.sheetLabels({ slot: { date: '', time: '', planned: false }, tz: TZ, now: NOW }).slotText, 'No free day found. Pick a time.');
  assert.equal(S.sheetLabels({ slot, tz: TZ, now: NOW }).nowText, 'Uploads start at once.');
  assert.equal(S.sheetLabels({ slot, tz: TZ, now: NOW, choice: 'slot', platformCount: 2 }).button, 'Schedule for today, 6:30 PM');
  assert.equal(S.sheetLabels({ slot, tz: TZ, now: NOW, choice: 'now', platformCount: 2 }).button, 'Publish now to 2 platforms');
  assert.equal(S.sheetLabels({ slot, tz: TZ, now: NOW, choice: 'now', platformCount: 1 }).button, 'Publish now to 1 platform');
});

// ---------- A2: the sheet in the fake DOM ----------
function open(over = {}) {
  const page = shellDocument();
  const { doc } = page;
  const sent = [];
  const toasts = [];
  const said = []; // what the sheet announces: [kind, text]. The region itself is written a moment later (core/a11y.js), so tests read this list.
  let t = NOW;
  const deps = {
    doc, now: () => t, ...(over.realAnnounce ? {} : { announce: (kind, text) => said.push([kind, text]) }),
    send: async (id, body) => { sent.push({ id, body }); if (over.hold) await over.hold.promise; if (over.sendError) throw over.sendError; return { postIds: ['pa', 'pb'] }; },
    loadPosts: over.loadPosts ?? (async () => over.posts ?? []),
    toast: (m) => toasts.push(m),
  };
  const sheet = S.openPublish({ video: { ...VIDEO, ...over.video }, accounts: over.accounts === undefined ? CONNECTED : over.accounts, settings: SETTINGS }, deps);
  const q = (sel) => doc.querySelector(sel);
  const box = (key) => doc.getElementById(`pub-pf-${key}`);
  const radio = (v) => doc.getElementById(`pub-when-${v}`);
  const h = {
    ...page, sheet, sent, toasts, said, q, box, radio,
    setNow: (ms) => { t = ms; },
    primary: () => q('[data-dialog-role="primary"]'),
    cancel: () => q('[data-dialog-role="cancel"]'),
    tickBox: (key, on) => { box(key).checked = on; box(key).dispatchEvent(new FakeEvent('change')); },
    choose: (v) => { for (const k of ['slot', 'now', 'pick']) radio(k).checked = k === v; radio(v).dispatchEvent(new FakeEvent('change')); },
    type: (id, value) => { const el = doc.getElementById(id); el.value = value; el.dispatchEvent(new FakeEvent('input')); },
    text: (id) => doc.getElementById(id)?.textContent ?? '',
  };
  return h;
}

test('opens as a sheet with the platforms ticked, Next free slot chosen with its time, the Now line, and focus on the first platform', async () => {
  const h = open();
  await tick();
  assert.equal(h.sheet.dialog.isOpen(), true);
  assert.equal(h.sheet.dialog.el.getAttribute('data-sheet'), '');
  assert.equal(h.sheet.dialog.titleEl.textContent, 'Publish this video');
  assert.deepEqual(['youtube', 'instagram', 'facebook'].map((k) => h.box(k).checked), [true, true, true]);
  assert.equal(h.radio('slot').checked, true);
  assert.equal(h.text('pub-slot-text'), 'Today, 6:30 PM', 'the default is the next free slot, named');
  assert.equal(h.text('pub-now-text'), 'Uploads start at once.');
  assert.equal(h.q('[data-pick]').hidden, true);
  assert.equal(h.primary().textContent, 'Schedule for today, 6:30 PM');
  assert.equal(h.doc.activeElement, h.box('youtube'), 'X10: focus goes to the first field');
  assert.match(h.q('.pp-publish__video').textContent, /Stop repeating yourself to AI/);
});

test('the Now choice and the ticks rename the button: "Publish now to 2 platforms"', async () => {
  const h = open();
  await tick();
  h.choose('now');
  assert.equal(h.primary().textContent, 'Publish now to 3 platforms');
  h.tickBox('facebook', false);
  assert.equal(h.primary().textContent, 'Publish now to 2 platforms');
  h.choose('pick');
  assert.equal(h.q('[data-pick]').hidden, false);
  assert.equal(h.doc.getElementById('pub-date').value, '2026-11-06', 'Pick a time starts from the slot');
  assert.equal(h.doc.getElementById('pub-time').value, '18:30');
});

test('Facebook over 90 s: off, unticked, the reason is visible and linked, and a send leaves Facebook out', async () => {
  const h = open({ video: { durationS: 136 } });
  await tick();
  const fb = h.box('facebook');
  assert.equal(fb.disabled, true);
  assert.equal(fb.checked, false);
  const why = h.doc.getElementById(fb.getAttribute('aria-describedby'));
  assert.match(why.textContent, /136 s\. Facebook Reels can be 90 s at most/);
  assert.equal(h.primary().textContent, 'Schedule for today, 6:30 PM');
  h.primary().click();
  await tick();
  assert.deepEqual(h.sent[0].body.platforms, ['youtube', 'instagram']);
});

test('published and queued destinations stay out of a new request bound to the shown approval', async () => {
  const h = open({ video: { durationS: 136, approvalId: 'shown-approval', lockedPlatforms: { youtube: 'Published', facebook: 'Queued' } } });
  await tick();
  for (const [key, reason] of [['youtube', 'Published'], ['facebook', 'Queued']]) {
    const box = h.box(key);
    assert.equal(box.disabled, true);
    assert.equal(box.checked, false);
    assert.equal(h.doc.getElementById(box.getAttribute('aria-describedby')).textContent, reason);
  }
  h.box('youtube').checked = true; // a restored form value still cannot submit a disabled destination
  h.primary().click();
  await tick();
  assert.deepEqual(h.sent[0].body.platforms, ['instagram']);
  assert.equal(h.sent[0].body.expectedApprovalId, 'shown-approval');
});

test('no platform ticked: nothing is sent, the reason is shown and said (assertive), and focus goes to the first platform box', async () => {
  const h = open();
  await tick();
  for (const k of ['youtube', 'instagram', 'facebook']) h.tickBox(k, false);
  h.primary().click();
  await tick();
  assert.equal(h.sent.length, 0);
  assert.equal(h.text('pub-pf-err'), 'Pick at least one platform.');
  assert.equal(h.doc.getElementById('pub-pf-err').hidden, false);
  assert.deepEqual(h.said, [['assertive', 'Pick at least one platform.']], 'it is said through the assertive region');
  assert.equal(h.doc.activeElement, h.box('youtube'));
  assert.equal(h.box('youtube').getAttribute('aria-invalid'), 'true');
  assert.match(h.box('youtube').getAttribute('aria-describedby'), /pub-pf-err/);
  h.tickBox('youtube', true);
  assert.equal(h.doc.getElementById('pub-pf-err').hidden, true, 'the message goes when he fixes it');
  assert.equal(h.box('youtube').getAttribute('aria-invalid'), null);
});

test('without an announce dep the sheet reaches the real assertive region (it is written a moment after it is emptied)', async () => {
  const h = open({ realAnnounce: true });
  await tick();
  for (const k of ['youtube', 'instagram', 'facebook']) h.tickBox(k, false);
  h.primary().click();
  await new Promise((r) => setTimeout(r, 120)); // core/a11y.js writes the text after 50 ms; bounded wait
  assert.equal(h.alert.textContent, 'Pick at least one platform.');
});

test('a past date: nothing is sent and focus goes to pub-date', async () => {
  const h = open();
  await tick();
  h.choose('pick');
  h.type('pub-date', '2026-11-05');
  h.type('pub-time', '18:30');
  h.primary().click();
  await tick();
  assert.equal(h.sent.length, 0);
  assert.equal(h.text('pub-when-err'), 'Pick a time in the future.');
  assert.equal(h.doc.activeElement, h.doc.getElementById('pub-date'));
  assert.equal(h.doc.getElementById('pub-date').getAttribute('aria-invalid'), 'true');
  assert.deepEqual(h.said, [['assertive', 'Pick a time in the future.']]);
});

test('a day without a time: focus goes to pub-time', async () => {
  const h = open();
  await tick();
  h.choose('pick');
  h.type('pub-date', '2026-11-09');
  h.type('pub-time', '');
  h.primary().click();
  await tick();
  assert.equal(h.doc.activeElement, h.doc.getElementById('pub-time'));
  assert.equal(h.text('pub-when-err'), 'Pick a day and time.');
});

test('Schedule sends the slot, closes, says "Publishing scheduled" and resolves the result', async () => {
  const h = open();
  await tick();
  h.primary().click();
  const result = await h.sheet.closed;
  assert.deepEqual(h.sent, [{ id: 'v1', body: { platforms: ['youtube', 'instagram', 'facebook'], date: '2026-11-06', time: '18:30' } }]);
  assert.deepEqual(result, { mode: 'scheduled', postIds: ['pa', 'pb'] });
  assert.equal(h.sheet.dialog.isOpen(), false);
  assert.deepEqual(h.toasts, ['Publishing scheduled']);
});

test('Now sends no date, keeps the sheet open with the live upload line and a Done button, and resolves when it closes', async () => {
  const h = open();
  await tick();
  h.choose('now');
  h.primary().click();
  await tick();
  assert.deepEqual(h.sent[0].body, { platforms: ['youtube', 'instagram', 'facebook'] });
  assert.equal(h.sheet.dialog.isOpen(), true, 'it stays open to show the uploads');
  const live = h.q('pp-job-status');
  assert.equal(live.getAttribute('post-ids'), 'pa,pb');
  assert.equal(h.text('pub-live'), 'Publishing started', 'said through the one status inside the sheet (the page regions are inert under a modal)');
  assert.deepEqual(h.said, []);
  assert.equal(h.primary().textContent, 'Done');
  assert.equal(h.cancel(), null, 'no Cancel once it is sent');
  h.primary().click();
  assert.deepEqual(await h.sheet.closed, { mode: 'now', postIds: ['pa', 'pb'] });
  assert.deepEqual(h.toasts, []);
});

test('one click is one send: a second click while it is sending does nothing', async () => {
  const h = open();
  await tick();
  h.primary().click();
  h.primary().click();
  await tick();
  assert.equal(h.sent.length, 1);
});

// ---------- H6: the sheet cannot be closed while the request is in flight ----------
const settledState = (promise) => { const s = { done: false, value: undefined }; promise.then((v) => { s.done = true; s.value = v; }); return s; };

test('while a send is in flight Esc and Cancel do nothing, Cancel says why, and a second press sends nothing; success then resolves with the result', async () => {
  const hold = deferred();
  const h = open({ hold });
  await tick();
  const closedState = settledState(h.sheet.closed);
  h.primary().click();
  await tick();
  assert.equal(h.sent.length, 1);
  assert.equal(h.primary().getAttribute('aria-busy'), 'true');
  assert.equal(h.primary().getAttribute('aria-disabled'), 'true');
  assert.equal(h.primary().textContent, 'Sending…');
  assert.equal(h.cancel().getAttribute('aria-disabled'), 'true', 'Cancel is off while it sends');
  const why = h.doc.getElementById(h.cancel().getAttribute('aria-describedby'));
  assert.match(why.textContent, /Publishing/, 'and the reason is visible text');
  assert.equal(h.doc.activeElement, h.primary(), 'focus stays inside the sheet');
  press(h.doc, 'Escape');
  h.cancel().click();
  h.primary().click();
  await tick();
  assert.equal(h.sheet.dialog.isOpen(), true, 'neither Esc nor Cancel closed it');
  assert.equal(h.sent.length, 1, 'a second press sent nothing');
  assert.equal(closedState.done, false, 'closed is still waiting');
  hold.resolve();
  const result = await h.sheet.closed;
  assert.deepEqual(result, { mode: 'scheduled', postIds: ['pa', 'pb'] });
  assert.equal(h.sheet.dialog.isOpen(), false);
  assert.deepEqual(h.toasts, ['Publishing scheduled']);
});

test('Esc during a Now send does not close it; the live upload line then appears and Done resolves the result', async () => {
  const hold = deferred();
  const h = open({ hold });
  await tick();
  h.choose('now');
  h.primary().click();
  await tick();
  press(h.doc, 'Escape');
  assert.equal(h.sheet.dialog.isOpen(), true);
  hold.resolve();
  await tick();
  assert.equal(h.sheet.dialog.isOpen(), true);
  assert.equal(h.q('pp-job-status').getAttribute('post-ids'), 'pa,pb');
  assert.equal(h.primary().textContent, 'Done');
  assert.equal(h.primary().getAttribute('aria-busy'), null);
  h.primary().click();
  assert.deepEqual(await h.sheet.closed, { mode: 'now', postIds: ['pa', 'pb'] });
});

test('a send that fails shows the error INSIDE the open sheet as visible text, gives Cancel and the button back, and Esc works again', async () => {
  const hold = deferred();
  const h = open({ hold });
  await tick();
  h.primary().click();
  await tick();
  hold.reject(new Error('Network error calling graph.facebook.com: ENOTFOUND'));
  await tick();
  assert.equal(h.sheet.dialog.isOpen(), true, 'it stays open');
  const err = h.doc.getElementById('pub-send-err');
  assert.equal(err.hidden, false);
  assert.match(err.textContent, /The PC could not reach the platform\. The internet may be down\./);
  assert.equal(h.sheet.dialog.el.contains(err), true, 'the text is inside the sheet');
  assert.deepEqual(h.said.at(-1), ['assertive', err.textContent], 'and it is also said');
  assert.equal(h.primary().textContent, 'Schedule for today, 6:30 PM', 'the button is back');
  for (const b of [h.primary(), h.cancel()]) assert.deepEqual([b.getAttribute('aria-disabled'), b.getAttribute('aria-busy')], [null, null]);
  assert.equal(h.text('pub-status'), '');
  press(h.doc, 'Escape');
  assert.equal(h.sheet.dialog.isOpen(), false, 'once nothing is in flight Esc closes it again');
  assert.equal(await h.sheet.closed, null);
});

test('safety net: if a close slips through while the request is in flight, closed still waits for the answer and delivers it', async () => {
  const ok = deferred();
  const a = open({ hold: ok });
  await tick();
  const aState = settledState(a.sheet.closed);
  a.primary().click();
  await tick();
  a.sheet.dialog.close(); // a path the sheet cannot hold back (the browser's own cancel with the focus outside)
  await tick();
  assert.equal(aState.done, false, 'closed does not report "nothing happened" while the POST runs');
  ok.resolve();
  assert.deepEqual(await a.sheet.closed, { mode: 'scheduled', postIds: ['pa', 'pb'] }, 'the caller still gets the result and can refresh');
  assert.deepEqual(a.toasts, ['Publishing scheduled'], 'and he is told');

  const bad = deferred();
  const b = open({ hold: bad });
  await tick();
  b.primary().click();
  await tick();
  b.sheet.dialog.el.dispatchEvent(new FakeEvent('cancel', { bubbles: false }));
  bad.reject(new Error('boom'));
  assert.equal(await b.sheet.closed, null);
  assert.equal(b.said.at(-1)[0], 'assertive', 'a failure after such a close is at least said');
});

// ---------- N1: a close the page cannot stop (Android back twice makes `cancel` non-cancelable; the browser closes the <dialog> itself) ----------
test('holdsClose: only a close request the page can still cancel is held', () => {
  assert.equal(S.holdsClose({ sending: true, cancelable: true }), true);
  assert.equal(S.holdsClose({ sending: true, cancelable: false }), false, 'a request that cannot be cancelled must reach pp-dialog, which then closes cleanly');
  assert.equal(S.holdsClose({ sending: false, cancelable: true }), false, 'nothing is held when nothing is in flight');
});

test('pp-dialog: a native close of the <dialog> (no Esc, no cancel the page could stop) still ends it: closed settles, the registry is cleared, focus goes back, once', async () => {
  const page = shellDocument();
  const opener = page.doc.createElement('button');
  page.doc.body.append(opener);
  opener.focus();
  let closes = 0;
  const dlg = createDialog({ title: 'Test', doc: page.doc, onClose: () => { closes += 1; } }).open();
  assert.equal(dialogsOpen(page.doc), 1);
  dlg.el.close(); // the browser's own close: no close() of pp-dialog was called
  assert.equal(dlg.isOpen(), false, 'pp-dialog knows it is closed');
  assert.equal(dialogsOpen(page.doc), 0, 'the open-dialog registry is cleared (later toasts are not held back)');
  assert.equal(await dlg.closed, undefined);
  assert.equal(dlg.el.isConnected, false);
  assert.equal(page.doc.activeElement, opener, 'focus is given back');
  assert.equal(closes, 1);
  const normal = createDialog({ title: 'Normal', doc: page.doc, onClose: () => { closes += 1; } }).open();
  normal.close('x');
  assert.equal(closes, 2, 'a normal close still runs onClose once (the close event it causes is ignored)');
});

test('the sheet: a native close while a Now send is in flight still settles closed with the result, clears the registry and tells him', async () => {
  const hold = deferred();
  const h = open({ hold });
  await tick();
  h.choose('now');
  h.primary().click();
  await tick();
  const state = settledState(h.sheet.closed);
  h.sheet.dialog.el.close(); // swiped back twice: the browser closes the dialog itself
  await tick();
  assert.equal(dialogsOpen(h.doc), 0, 'the registry no longer holds the dialog');
  assert.equal(state.done, false, 'closed still waits for the request');
  hold.resolve();
  assert.deepEqual(await h.sheet.closed, { mode: 'now', postIds: ['pa', 'pb'] });
  assert.deepEqual(h.toasts, ['Publishing started'], 'there is no progress view to draw, so he is told');
  assert.equal(h.q('pp-job-status'), null, 'nothing was drawn into the closed dialog');
});

test('the sheet: a cancel event that cannot be cancelled while sending ends the sheet cleanly too', async () => {
  const hold = deferred();
  const h = open({ hold });
  await tick();
  h.primary().click();
  await tick();
  h.sheet.dialog.el.dispatchEvent(new FakeEvent('cancel', { bubbles: false, cancelable: false }));
  await tick();
  assert.equal(dialogsOpen(h.doc), 0);
  hold.resolve();
  assert.deepEqual(await h.sheet.closed, { mode: 'scheduled', postIds: ['pa', 'pb'] });
  assert.deepEqual(h.toasts, ['Publishing scheduled']);
});

test('a send that fails keeps the sheet open, says what to do in plain words, and lets him press again', async () => {
  const h = open({ sendError: new Error('Network error calling graph.facebook.com: ENOTFOUND') });
  await tick();
  h.primary().click();
  await tick();
  assert.equal(h.sheet.dialog.isOpen(), true);
  assert.match(h.text('pub-send-err'), /The PC could not reach the platform\. The internet may be down\./);
  assert.equal(h.said.at(-1)[0], 'assertive');
  assert.match(h.said.at(-1)[1], /could not reach the platform/);
  assert.equal(h.primary().getAttribute('aria-busy'), null);
  h.primary().click();
  await tick();
  assert.equal(h.sent.length, 2, 'he can try again');
});

test('a send error with a v1 page name in its hint renders the hint as a link (whereToFix wiring)', async () => {
  const err = Object.assign(new Error('API key is invalid.'), { hint: 'Update the key in Setup → Secrets.' });
  const h = open({ sendError: err });
  await tick();
  h.primary().click();
  await tick();
  const errEl = h.doc.getElementById('pub-send-err');
  assert.equal(errEl.hidden, false, 'error element is visible');
  const link = errEl.querySelector('a');
  assert.ok(link !== null, 'a link must be inside pub-send-err when the hint names a v1 page');
  assert.equal(link.getAttribute('href'), '#/settings/ai?tab=secrets');
  assert.match(link.textContent, /Settings › AI and keys › Keys/);
});

test('a slot that passed while the sheet was open is refreshed and NOTHING is sent; the second press sends the new time', async () => {
  const h = open();
  await tick();
  h.setNow(Date.parse('2026-11-06T14:00:00.000Z')); // 7:30 PM in India: the 6:30 PM slot he was shown has passed
  h.primary().click();
  await tick();
  assert.equal(h.sent.length, 0);
  assert.equal(h.text('pub-slot-text'), 'Tomorrow, 6:30 PM');
  assert.equal(h.primary().textContent, 'Schedule for tomorrow, 6:30 PM');
  assert.match(h.text('pub-status'), /That time has passed\. The next free slot is tomorrow, 6:30 PM\. Press the button again to confirm\./);
  assert.equal(h.doc.activeElement, h.primary());
  h.primary().click();
  await tick();
  assert.equal(h.sent[0].body.date, '2026-11-07');
});

test('a refreshed slot does not overwrite a day he typed; with no usable slot at all the sheet switches to Pick a time and asks', async () => {
  const typed = open();
  await tick();
  typed.choose('pick');
  typed.type('pub-date', '2026-11-12');
  typed.choose('slot');
  typed.setNow(Date.parse('2026-11-06T14:00:00.000Z'));
  typed.primary().click();
  await tick();
  assert.equal(typed.sent.length, 0);
  assert.equal(typed.doc.getElementById('pub-date').value, '2026-11-12', 'his own day stays');
  assert.equal(typed.text('pub-slot-text'), 'Tomorrow, 6:30 PM');

  const page = shellDocument();
  const settings = { publishing: { ...SETTINGS.publishing, postTimes: { youtube: '18:30' } } };
  const sent = [];
  let clock = NOW;
  const sheet = S.openPublish({ video: VIDEO, accounts: null, settings }, { doc: page.doc, now: () => clock, send: async (id, body) => { sent.push(body); return {}; }, loadPosts: async () => [], toast() {} });
  await tick();
  clock = Date.parse('2026-11-06T14:00:00.000Z'); // the 6:30 PM slot he was shown has passed...
  settings.publishing.postTimes.youtube = 'not a time'; // ...and from now on no day can be worked out
  page.doc.querySelector('[data-dialog-role="primary"]').click();
  await tick();
  assert.equal(sent.length, 0);
  assert.equal(page.doc.getElementById('pub-when-pick').checked, true, 'switched to Pick a time so the message is in view');
  assert.equal(page.doc.activeElement, page.doc.getElementById('pub-date'));
  assert.equal(page.doc.getElementById('pub-when-err').textContent, 'Pick a time in the future.', 'the Pick fields still hold the slot that has now passed');
  sheet.dialog.close();
});

test('one video a day: another video within 20 hours of the chosen time shows a nudge and moves the free slot', async () => {
  const posts = [{ content_id: 'other', title: 'RAG kya hai?', state: 'scheduled', scheduled_at: '2026-11-06T13:30:00.000Z', published_at: null }];
  const h = open({ posts });
  await tick();
  assert.equal(h.text('pub-slot-text'), 'Tomorrow, 6:30 PM', 'today is taken, so the next free day is offered');
  assert.equal(h.q('.pp-publish__nudge').hidden, true);
  h.choose('now');
  assert.match(h.text('pub-nudge'), /Within 20 h: "RAG kya hai\?" \(scheduled /);
  assert.equal(h.q('.pp-publish__nudge').hidden, false);
  h.choose('slot');
  assert.equal(h.q('.pp-publish__nudge').hidden, true);
});

test('a planned time that is still ahead is the default and says so; posts that cannot be loaded do not stop the sheet', async () => {
  const planned = open({ video: { plannedAt: '2026-11-06T15:30:00.000Z' } });
  await tick();
  assert.equal(planned.text('pub-slot-text'), 'Your planned time: today, 9:00 PM');
  const broken = open({ loadPosts: async () => { throw new Error('offline'); } });
  await tick();
  assert.equal(broken.sheet.dialog.isOpen(), true);
  assert.match(broken.text('pub-status'), /Could not check your other videos/);
  assert.equal(broken.text('pub-slot-text'), 'Today, 6:30 PM');
});

test('Cancel and Esc close it without sending and resolve null', async () => {
  const a = open();
  await tick();
  a.cancel().click();
  assert.equal(await a.sheet.closed, null);
  const b = open();
  await tick();
  press(b.doc, 'Escape');
  assert.equal(await b.sheet.closed, null);
  assert.equal(b.sent.length + a.sent.length, 0);
});

test('a video with no platform to offer says so instead of an empty form', async () => {
  const page = shellDocument();
  const none = S.openPublish({ video: { ...VIDEO, targetPlatforms: ['youtube'] }, accounts: null, settings: { publishing: { ...SETTINGS.publishing, platforms: ['facebook'] } } }, { doc: page.doc, now: () => NOW, send: async () => ({}), loadPosts: async () => [], toast() {} });
  assert.match(page.doc.querySelector('.pp-publish__none').textContent, /No platform is switched on for this video/);
  assert.equal(page.doc.querySelector('[data-dialog-role="primary"]').getAttribute('aria-disabled'), 'true');
  none.dialog.close();
});

test('a V2 entry without a current approval cannot send a publish request', () => {
  const { doc } = shellDocument();
  const sheet = S.openPublish({ video: VIDEO, settings: SETTINGS, requireApproval: true }, { doc, send: () => assert.fail('must not send') });
  assert.match(doc.querySelector('.pp-publish__none').textContent, /current approval could not be loaded/);
  const primary = doc.querySelector('[data-dialog-role="primary"]');
  assert.equal(primary.getAttribute('aria-disabled'), 'true');
  primary.click();
  sheet.dialog.close();
});

// ---------- B: the real sheet in Chrome (integration worktree only) ----------
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const FIXTURE_HTML = '<!doctype html><html lang="en" data-look="reelpop" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/v2/css/fixture.css"></head><body><main id="view" data-kind="v2"><h1 tabindex="-1">Videos</h1></main><div id="announce-polite"></div><div id="alert-region"></div><script type="module" src="/fixture.js"></script></body></html>';
const FIXTURE_JS = `
import { openPublish } from '/v2/shared/publish-sheet.js';
const q = new URLSearchParams(location.search);
const now = Date.parse('2026-11-06T04:00:00.000Z');
window.__sent = [];
const video = { id: 'v1', title: 'Stop repeating yourself to AI', targetPlatforms: ['youtube', 'instagram'], plannedAt: null, durationS: Number(q.get('dur') ?? 58), fbReady: false, fbNeedsReview: false };
const settings = { publishing: { platforms: ['youtube', 'instagram', 'facebook'], postTimes: { youtube: '18:30' }, timezone: 'Asia/Kolkata' } };
document.getElementById('view').querySelector('h1').focus();
// ?hold=1: the request stays in flight until the test calls window.__release()
const hold = q.get('hold') ? new Promise((resolve) => { window.__release = resolve; }) : null;
window.__sheet = openPublish({ video, accounts: null, settings }, { now: () => now, send: async (id, body) => { window.__sent.push(body); if (hold) await hold; return { postIds: ['pa'] }; }, loadPosts: async () => [], toast() {} });
window.__sheet.closed.then((result) => { window.__closedWith = result ?? 'none'; });
window.__ready = true;
`;

function startFixtureServer() {
  const css = fs.readFileSync(path.join(PUBLIC, 'v2', 'css', 'v2.css'), 'utf8');
  const withSheet = css.includes('components/publish.css') ? css : css.replace(/(@layer [^;]+;)/, "$1\n@import url('./components/publish.css') layer(components);");
  const generated = { '/fixture.html': ['text/html', FIXTURE_HTML], '/fixture.js': ['text/javascript', FIXTURE_JS], '/v2/css/fixture.css': ['text/css', withSheet] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const gen = generated[url.pathname];
    if (gen) { res.writeHead(200, { 'content-type': gen[0] }); res.end(gen[1]); return; }
    const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

let booting = null;
async function boot(t) {
  if (process.env.ASM_SKIP_BROWSER) { t.skip('ASM_SKIP_BROWSER is set: no browser on this PC'); return null; }
  const cdp = await import('../src/media/cdp.js').catch(() => null);
  if (!cdp || !cdp.locateBrowser()) { t.skip('no browser installed'); return null; }
  booting ??= (async () => {
    const { server, base } = await startFixtureServer();
    const browser = await cdp.launchBrowser({ width: 1440, height: 900 });
    const { targetId } = await browser.cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (m, p = {}) => browser.cdp.send(m, p, sessionId);
    await send('Page.enable');
    await send('Runtime.enable');
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.text}: ${r.exceptionDetails.exception?.description ?? ''}`);
      return r.result.value;
    };
    const load = async ({ width, query = '' }) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Page.navigate', { url: `${base}/fixture.html?n=${Math.random()}${query}` });
      for (let i = 0; i < 60; i += 1) { if (await evalJs('window.__ready === true').catch(() => false)) break; await new Promise((r) => setTimeout(r, 150)); }
      await new Promise((r) => setTimeout(r, 300));
    };
    // real input events (a synthetic KeyboardEvent never triggers the browser's own close request, a CDP key press does)
    const key = async (name, code) => {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
    };
    const click = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    };
    return { evalJs, load, key, click, close: async () => { await browser.close().catch(() => {}); server.close(); } };
  })();
  return booting;
}
test.after(async () => { if (booting) await (await booting).close(); });

test('browser: desktop 1440: a dialog with the platforms ticked, Next free slot chosen and named, focus on the first platform', async (t) => {
  const b = await boot(t);
  if (!b) return;
  await b.load({ width: 1440 });
  assert.equal(await b.evalJs('document.activeElement.id'), 'pub-pf-youtube');
  assert.equal(await b.evalJs('document.getElementById("pub-slot-text").textContent'), 'Today, 6:30 PM');
  assert.equal(await b.evalJs('document.getElementById("pub-when-slot").checked'), true);
  assert.equal(await b.evalJs('document.getElementById("pub-now-text").textContent'), 'Uploads start at once.');
  assert.equal(await b.evalJs('document.querySelector("dialog.pp-dialog").open'), true);
  assert.equal(await b.evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways scroll');
});

test('browser: phone 390: a bottom sheet, no sideways scroll, the main button is at least 44 px tall', async (t) => {
  const b = await boot(t);
  if (!b) return;
  await b.load({ width: 390 });
  const r = JSON.parse(await b.evalJs('JSON.stringify((() => { const d = document.querySelector("dialog.pp-dialog").getBoundingClientRect(); const p = document.querySelector("[data-dialog-role=primary]").getBoundingClientRect(); return { right: d.right, bottom: d.bottom, left: d.left, ph: p.height, vw: innerWidth, vh: innerHeight, over: document.documentElement.scrollWidth > innerWidth }; })())'));
  assert.ok(r.left >= 0 && r.right <= r.vw + 1, 'inside the width');
  assert.ok(Math.abs(r.bottom - r.vh) <= 2, `sits on the bottom edge (bottom ${r.bottom}, viewport ${r.vh})`);
  assert.ok(r.ph >= 44, `main button ${r.ph} px`);
  assert.equal(r.over, false);
});

test('browser: Facebook over 90 s is disabled with its reason on screen; no platform and a past date move focus as planned', async (t) => {
  const b = await boot(t);
  if (!b) return;
  await b.load({ width: 1440, query: '&dur=136' });
  assert.equal(await b.evalJs('document.getElementById("pub-pf-facebook").disabled'), true);
  assert.match(await b.evalJs('document.getElementById(document.getElementById("pub-pf-facebook").getAttribute("aria-describedby")).textContent'), /90 s at most/);
  await b.evalJs('for (const k of ["youtube","instagram"]) { const e = document.getElementById("pub-pf-" + k); e.click(); } document.querySelector("[data-dialog-role=primary]").click()');
  assert.equal(await b.evalJs('document.activeElement.id'), 'pub-pf-youtube');
  let said = '';
  for (let i = 0; i < 20 && !said; i += 1) { // the region is written about 50 ms after it is emptied (core/a11y.js): bounded wait, at most 1 s
    said = await b.evalJs('document.getElementById("alert-region").textContent');
    if (!said) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(said, 'Pick at least one platform.');
  await b.evalJs('document.getElementById("pub-pf-youtube").click(); document.getElementById("pub-when-pick").click()');
  await b.evalJs('const d = document.getElementById("pub-date"); d.value = "2026-11-05"; d.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("[data-dialog-role=primary]").click()');
  assert.equal(await b.evalJs('document.activeElement.id'), 'pub-date');
  assert.equal(await b.evalJs('window.__sent.length'), 0);
});

test('browser: Esc, a click on the scrim and Cancel do nothing while the request is in flight; when it settles the sheet reports the result (H6)', async (t) => {
  const b = await boot(t);
  if (!b) return;
  const waitFor = async (expression) => { // bounded: at most 4 s
    for (let i = 0; i < 40; i += 1) { if (await b.evalJs(expression)) return true; await new Promise((r) => setTimeout(r, 100)); }
    return false;
  };
  await b.load({ width: 1440, query: '&hold=1' });
  await b.evalJs('document.querySelector("[data-dialog-role=primary]").click()');
  assert.equal(await waitFor('window.__sent.length === 1'), true, 'the request is in flight');
  assert.equal(await b.evalJs('document.querySelector("[data-dialog-role=cancel]").getAttribute("aria-disabled")'), 'true');
  assert.match(await b.evalJs('document.getElementById("pub-status").textContent'), /Publishing/, 'the reason is on screen');
  await b.key('Escape', 27); // a real key press: the browser would close the dialog if the sheet did not hold it
  await b.click(5, 5); // the scrim, outside the panel
  await b.evalJs('document.querySelector("[data-dialog-role=cancel]").click()');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await b.evalJs('document.querySelector("dialog.pp-dialog").open'), true, 'still open');
  assert.equal(await b.evalJs('window.__closedWith === undefined'), true, 'closed has not reported yet');
  assert.equal(await b.evalJs('window.__sent.length'), 1, 'and nothing was sent twice');
  await b.evalJs('window.__release()');
  assert.equal(await waitFor('window.__closedWith && window.__closedWith.mode === "scheduled"'), true, 'closed reports the result');
  assert.equal(await b.evalJs('document.querySelector("dialog.pp-dialog")'), null, 'and the sheet is gone');
});

test('browser: defaults-strip: a settings link appears in the sheet body linking to the publishing-mode setting; no sideways scroll at 390', async (t) => {
  const b = await boot(t);
  if (!b) return;
  await b.load({ width: 1440 });
  assert.equal(await b.evalJs('document.querySelector("[data-strip=defaults]") !== null'), true, 'defaults strip element is in the sheet');
  const href = await b.evalJs('document.querySelector("[data-strip=defaults]")?.getAttribute("href") ?? ""');
  assert.match(href, /publishing\.mode/, 'href links to the publishing-mode setting');
  await b.load({ width: 390 });
  assert.equal(await b.evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways scroll at 390');
});

test('browser: phone 390 (wave 4): every target in the sheet is 44 px, the Publish button is the wide one and in view, the 90 s button spans the card, the body has side padding', async (t) => {
  const b = await boot(t);
  if (!b) return;
  await b.load({ width: 390, query: '&dur=136' }); // a video over the Facebook limit: the Make the 90 s version button is drawn
  const r = JSON.parse(await b.evalJs(`JSON.stringify((() => {
    const dlg = document.querySelector('dialog.pp-dialog');
    const seen = (el) => el.getClientRects().length > 0;
    const rect = (sel) => dlg.querySelector(sel).getBoundingClientRect();
    const targets = [...dlg.querySelectorAll('button, a[href], select, textarea, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), label.opt')].filter(seen);
    const small = targets.map((el) => [el.tagName + '.' + el.className, Math.round(el.getBoundingClientRect().height)]).filter(([, h]) => h < 44);
    return {
      small, primary: rect('[data-dialog-role=primary]').width, cancel: rect('[data-dialog-role=cancel]').width, footBottom: rect('.pp-dialog__foot').bottom, vh: innerHeight,
      make: rect('[data-action=make-fb]').width, card: rect('label.opt').width, padLeft: parseFloat(getComputedStyle(dlg.querySelector('.pp-dialog__body')).paddingInlineStart), over: document.documentElement.scrollWidth > innerWidth,
    };
  })())`));
  assert.deepEqual(r.small, [], 'no target under 44 px');
  assert.ok(r.primary > r.cancel * 1.5, `the Publish button (${r.primary} px) is much wider than Cancel (${r.cancel} px)`);
  assert.ok(r.footBottom <= r.vh + 1, 'the footer with the Publish button is in view');
  assert.ok(r.make >= r.card * 0.9, `the 90 s button (${r.make} px) spans the card (${r.card} px)`);
  assert.ok(r.padLeft >= 16, 'side padding');
  assert.equal(r.over, false);
});
