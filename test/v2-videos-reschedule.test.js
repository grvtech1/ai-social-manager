// R4-V2 wave 4: "Change time" for a scheduled video (parity row 5). The v1 page had a private dialog in studio.js (a date and a time, Save,
// POST /api/content/:id/reschedule, which moves every scheduled post). The v2 dialog is built on pp-dialog, applies the Publish sheet's own
// rules (a time that has passed is refused before anything is sent; another video within 20 h gets the one-a-day nudge), shows a visible
// success line (a toast, which the polite region reads) and a visible failure line inside the open dialog (and says it), and gives the focus
// back to the button that opened it. Dependency-free: node built-ins and the fake DOM of test/v2-fake-dom.mjs.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-videos-reschedule.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { shellDocument, FakeEvent } from './v2-fake-dom.mjs';

const M = await import('../public/v2/features/videos/reschedule.dialog.js');
const { STRINGS } = await import('../public/v2/strings/en.js');

const NOW = Date.parse('2026-11-06T12:00:00Z'); // 17:30 in Kolkata, a Friday
const TZ = 'Asia/Kolkata';
const SCHEDULED = '2026-11-08T13:00:00Z'; // Sun 8 Nov, 6:30 PM in Kolkata
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, tries = 60) => { for (let i = 0; i < tries && !(await cond()); i += 1) await sleep(25); };

// ---------- the rules (pure) ----------
test('rescheduleDecision: a missing day or time asks for it, a time that has passed is refused, a future time is sent as typed', () => {
  const at = (date, time) => M.rescheduleDecision({ date, time, tz: TZ, now: NOW });
  assert.deepEqual({ ...at('', '18:30') }, { kind: 'error', message: 'Pick a day and time.', field: 'date' });
  assert.deepEqual({ ...at('2026-11-07', '') }, { kind: 'error', message: 'Pick a day and time.', field: 'time' });
  assert.deepEqual({ ...at('2026-11-06', '17:00') }, { kind: 'error', message: 'That time has passed. Pick a time in the future.', field: 'date' });
  assert.deepEqual({ ...at('2026-11-06', '17:30') }, { kind: 'error', message: 'That time has passed. Pick a time in the future.', field: 'date' }, 'right now is already past');
  const ok = at('2026-11-07', '18:30');
  assert.equal(ok.kind, 'send');
  assert.deepEqual({ ...ok.body }, { date: '2026-11-07', time: '18:30' });
  assert.equal(ok.at, Date.parse('2026-11-07T13:00:00Z'));
});

test('rescheduleLabel: the button names the result, as the Publish button does', () => {
  assert.equal(M.rescheduleLabel({ date: '2026-11-07', time: '18:30', tz: TZ, now: NOW }), 'Move to tomorrow, 6:30 PM');
  assert.equal(M.rescheduleLabel({ date: '', time: '18:30', tz: TZ, now: NOW }), 'Move video');
});

// ---------- the dialog ----------
function setup({ posts = [], scheduledAt = SCHEDULED, send = null, loadPosts = null } = {}) {
  const s = shellDocument();
  const opener = s.doc.createElement('button');
  opener.setAttribute('type', 'button');
  opener.textContent = 'Change time';
  s.view.append(opener);
  opener.focus();
  const said = [];
  const toasts = [];
  const sent = [];
  const clock = { now: NOW };
  const deps = {
    doc: s.doc, now: () => clock.now, announce: (kind, text) => said.push([kind, text]), toast: (text, opts) => toasts.push([text, opts]),
    send: send ?? (async (id, body) => { sent.push([id, body]); return { moved: 1, at: '2026-11-09T13:00:00.000Z' }; }),
    loadPosts: loadPosts ?? (async () => posts),
  };
  const h = M.openReschedule({ video: { id: 'c9', title: 'Claude memory' }, scheduledAt, tz: TZ, posts }, deps);
  const q = (sel) => h.dialog.el.querySelector(sel);
  const primary = () => h.dialog.footerEl.querySelector('[data-dialog-role="primary"]');
  const cancel = () => h.dialog.footerEl.querySelector('[data-dialog-role="cancel"]');
  const type = (el, value) => { el.value = value; el.dispatchEvent(new FakeEvent('input')); };
  return { ...s, opener, said, toasts, sent, h, q, primary, cancel, type, clock };
}

test('it opens as a sheet named Change time, with the day and the time the video has now, and says so in words', () => {
  const t = setup();
  assert.equal(t.h.dialog.isOpen(), true);
  assert.equal(t.h.dialog.titleEl.textContent, 'Change time');
  assert.equal(t.q('#resched-date').value, '2026-11-08');
  assert.equal(t.q('#resched-time').value, '18:30');
  assert.match(t.h.dialog.el.textContent, /Now set for Sun 8 Nov, 6:30 PM\./);
  assert.match(t.h.dialog.el.textContent, /Time \(Asia\/Kolkata\)/);
  assert.match(t.h.dialog.el.textContent, /Claude memory/);
  assert.equal(t.primary().textContent, 'Move to Sun 8 Nov, 6:30 PM');
  assert.match(t.h.dialog.el.textContent, /The computer must be on at the new time\./);
  assert.ok(t.q('#resched-date').getAttribute('aria-describedby')?.includes('resched-err'), 'the field points at its message');
});

test('the one-a-day nudge: another video within 20 h of the chosen time is named; moving away clears it', () => {
  const other = { content_id: 'c2', title: 'Other video', state: 'scheduled', scheduled_at: '2026-11-08T05:00:00Z' };
  const t = setup({ posts: [other, { content_id: 'c9', title: 'Claude memory', state: 'scheduled', scheduled_at: SCHEDULED }] });
  const nudge = t.q('#resched-nudge');
  assert.equal(nudge.hidden, false);
  assert.match(nudge.textContent, /Within 20 h: "Other video" \(scheduled /);
  assert.match(nudge.textContent, /One video a day works best\./);
  t.type(t.q('#resched-date'), '2026-11-20');
  assert.equal(t.q('#resched-nudge').hidden, true);
  t.type(t.q('#resched-date'), '2026-11-08');
  assert.equal(t.q('#resched-nudge').hidden, false, 'and it comes back when the day does');
});

test('a time that has passed is refused before anything is sent: the message sits by the field, focus goes there, it is said', () => {
  const t = setup();
  t.type(t.q('#resched-date'), '2026-11-06');
  t.type(t.q('#resched-time'), '17:00');
  t.primary().click();
  assert.deepEqual(t.sent, []);
  const err = t.q('#resched-err');
  assert.equal(err.hidden, false);
  assert.equal(err.textContent, 'That time has passed. Pick a time in the future.');
  assert.equal(t.q('#resched-date').getAttribute('aria-invalid'), 'true');
  assert.equal(t.doc.activeElement, t.q('#resched-date'), 'focus is on the field to fix');
  assert.deepEqual(t.said.at(-1), ['assertive', 'That time has passed. Pick a time in the future.']);
  t.type(t.q('#resched-time'), '19:30');
  assert.equal(t.q('#resched-err').hidden, true, 'the old message goes when the time changes');
  assert.equal(t.q('#resched-date').getAttribute('aria-invalid'), null);
});

test('a time that passes while the dialog is open is caught at the click: the clock moves, the fields do not', () => {
  const t = setup();
  t.clock.now = Date.parse('2026-11-08T14:00:00Z'); // after the 18:30 the fields still say
  t.primary().click();
  assert.deepEqual(t.sent, []);
  assert.equal(t.q('#resched-err').textContent, 'That time has passed. Pick a time in the future.');
  assert.equal(t.doc.activeElement, t.q('#resched-date'));
});

test('a good time is sent once as typed, the dialog closes, the success line is shown (and read), focus is back on the opener', async () => {
  const t = setup();
  t.type(t.q('#resched-date'), '2026-11-07');
  t.type(t.q('#resched-time'), '18:30');
  assert.equal(t.primary().textContent, 'Move to tomorrow, 6:30 PM');
  t.primary().click();
  t.primary()?.click(); // a second click while it is sending does nothing
  const result = await t.h.closed;
  assert.deepEqual(t.sent, [['c9', { date: '2026-11-07', time: '18:30' }]]);
  assert.equal(result.at, '2026-11-09T13:00:00.000Z');
  assert.equal(t.h.dialog.isOpen(), false);
  assert.equal(t.toasts.length, 1);
  assert.equal(t.toasts[0][0], 'Moved to tomorrow, 6:30 PM.');
  assert.equal(t.doc.activeElement, t.opener, 'focus is back on the button that opened it');
});

test('while it is sending the dialog cannot be closed or sent twice: Cancel is off and says why, the button is busy', async () => {
  let release;
  const send = () => new Promise((resolve) => { release = () => resolve({ moved: 1, at: '2026-11-09T13:00:00.000Z' }); });
  const t = setup({ send });
  t.primary().click();
  assert.equal(t.primary().getAttribute('aria-busy'), 'true');
  assert.equal(t.cancel().getAttribute('aria-disabled'), 'true');
  assert.match(t.q('#resched-status').textContent, /Keep this window open/);
  assert.equal(t.cancel().getAttribute('aria-describedby'), 'resched-status', 'the reason is visible and linked');
  t.cancel().click();
  assert.equal(t.h.dialog.isOpen(), true, 'Cancel does nothing while sending');
  release();
  await t.h.closed;
  assert.equal(t.h.dialog.isOpen(), false);
});

test('when the server says no, the reason is shown INSIDE the open dialog and said, the button is free, focus is on it, nothing closes', async () => {
  const refuse = async () => { throw Object.assign(new Error('Choose a future time'), { hint: 'Pick a later time.' }); };
  const t = setup({ send: refuse });
  t.primary().click();
  await until(() => t.q('#resched-send-err').hidden === false);
  assert.equal(t.h.dialog.isOpen(), true);
  assert.match(t.q('#resched-send-err').textContent, /Choose a future time/);
  assert.match(t.q('#resched-send-err').textContent, /Pick a later time\./);
  assert.deepEqual(t.said.at(-1), ['assertive', t.q('#resched-send-err').textContent]);
  assert.equal(t.primary().getAttribute('aria-busy'), null);
  assert.equal(t.primary().getAttribute('aria-disabled'), null);
  assert.equal(t.cancel().getAttribute('aria-disabled'), null);
  assert.equal(t.doc.activeElement, t.primary());
  assert.equal(t.toasts.length, 0, 'no success line after a failure');
  t.cancel().click();
  assert.equal(await t.h.closed, null, 'closed says nothing was changed');
  assert.equal(t.doc.activeElement, t.opener, 'Cancel also gives the focus back');
});

test('when the other videos cannot be read, the dialog still works and says the one-a-day check is off', async () => {
  const t = setup({ posts: null, loadPosts: async () => { throw new Error('offline'); } });
  await until(() => /one-a-day check is off/.test(t.q('#resched-status').textContent));
  assert.match(t.q('#resched-status').textContent, /Could not check your other videos, so the one-a-day check is off\./);
  t.primary().click();
  await t.h.closed;
  assert.equal(t.sent.length, 1);
});

test('a server error with a v1 page name in its hint renders the hint as a link (whereToFix wiring)', async () => {
  const refuse = async () => { throw Object.assign(new Error('API key is invalid.'), { hint: 'Update the key in Setup → Secrets.' }); };
  const t = setup({ send: refuse });
  t.primary().click();
  await until(() => t.q('#resched-send-err').hidden === false);
  const errEl = t.q('#resched-send-err');
  const link = errEl.querySelector('a');
  assert.ok(link !== null, 'a link must be inside resched-send-err when hint names a v1 page');
  assert.equal(link.getAttribute('href'), '#/settings/ai?tab=secrets');
  assert.match(link.textContent, /Settings › AI and keys › Keys/);
});

test('the words are in the strings file, plain English, and the dialog has no markup string of its own', async () => {
  const R = STRINGS.videos.reschedule;
  assert.equal(R.title, 'Change time');
  assert.equal(STRINGS.videos.actions.changeTime, 'Change time');
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../public/v2/features/videos/reschedule.dialog.js', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(src, /\.innerHTML|insertAdjacentHTML|style=|confirm\s*\(/);
  assert.ok(src.split('\n').length <= 400);
});
