// R4-V2 wave 4, parity row 5: the Publish sheet gets (1) the Instagram Trial Reel choice, with v1's rule, (2) the "Make the 90 s version" button
// for a video over the Facebook limit, with a visible job line, and the Publish button explaining while nothing can go out, (3) the phone items
// (44 px targets, a wide Publish button, safe-area and keyboard room). Dependency-free: node + the fake DOM; no browser (the Chrome checks are in
// v2-publish-sheet-browser.test.js, run by the captain).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { shellDocument, FakeEvent } from './v2-fake-dom.mjs';
import * as S from '../public/v2/shared/publish-sheet.js';
import * as X from '../public/v2/shared/publish-extras.js';
import { canTrialReel } from '../public/js/can-do.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-11-06T04:00:00.000Z'); // 9:30 AM in India, the usual time is 6:30 PM
const SETTINGS = { publishing: { platforms: ['youtube', 'instagram', 'facebook'], postTimes: { youtube: '18:30' }, timezone: TZ } };
const CONNECTED = { youtube: { status: 'connected' }, instagram: { status: 'connected', details: {} }, facebook: { status: 'connected' } };
const VIDEO = { id: 'v1', title: 'Stop repeating yourself to AI', targetPlatforms: ['youtube', 'instagram'], plannedAt: null, durationS: 58, fbReady: false, fbNeedsReview: false };
const LONG = { durationS: 136 }; // over the 90 s Facebook limit, no cut yet
const tick = () => new Promise((r) => setImmediate(r));
const deferred = () => { const d = {}; d.promise = new Promise((res, rej) => { d.resolve = res; d.reject = rej; }); return d; };

/** A stand-in for the jobs poller: the test emits what the poller would send. */
function jobsBus() {
  const subs = new Set();
  return { subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); }, emit: (ev) => [...subs].forEach((fn) => fn(ev)), count: () => subs.size };
}

function open(over = {}) {
  const page = shellDocument();
  const { doc } = page;
  const sent = [];
  const said = [];
  const toasts = [];
  const cuts = [];
  const loads = [];
  const jobs = jobsBus();
  const looks = [];
  const polls = [];
  const viewport = { fns: new Set(), addEventListener(t, f) { this.fns.add(f); }, removeEventListener(t, f) { this.fns.delete(f); }, resize() { for (const f of [...this.fns]) f({ type: 'resize' }); } };
  const deps = {
    doc, now: () => NOW, viewport, announce: (kind, text) => said.push([kind, text]), toast: (m) => toasts.push(m),
    send: async (id, body) => { sent.push({ id, body }); return { postIds: ['pa'] }; },
    loadPosts: async () => [],
    makeCut: async (id) => { cuts.push(id); if (over.cutError) throw over.cutError; return { queued: true, renderId: 'r1', jobId: 'jfb' }; },
    loadMedia: async (id) => { loads.push(id); return over.media ?? { durationS: 136, fbReady: true, fbNeedsReview: true }; },
    subscribeJobs: jobs.subscribe,
    lookupJob: async (id) => { looks.push(id); return { id, status: over.jobStatus ?? 'running' }; },
    pollNow: () => polls.push(1),
  };
  // over.laptop: the page's own flag (the shell may know better); over.hostname: the host the page was opened on (default: unknown, which counts as the laptop in a test page)
  const flag = over.laptop === undefined ? {} : { laptop: over.laptop };
  const sheet = S.openPublish({ video: { ...VIDEO, ...over.video }, accounts: over.accounts === undefined ? CONNECTED : over.accounts, settings: SETTINGS, ...flag }, { ...deps, ...(over.hostname === undefined ? {} : { hostname: over.hostname }) });
  const q = (sel) => doc.querySelector(sel);
  const h = {
    ...page, sheet, sent, said, toasts, cuts, loads, looks, polls, jobs, viewport, q,
    box: (key) => doc.getElementById(`pub-pf-${key}`),
    radio: (v) => doc.getElementById(`pub-when-${v}`),
    trial: (v) => doc.getElementById(`pub-trial-${v}`),
    primary: () => q('[data-dialog-role="primary"]'),
    cancel: () => q('[data-dialog-role="cancel"]'),
    makeBtn: () => q('[data-action="make-fb"]'),
    text: (id) => doc.getElementById(id)?.textContent ?? '',
    tickBox: (key, on) => { h.box(key).checked = on; h.box(key).dispatchEvent(new FakeEvent('change')); },
    pickTrial: (v) => { for (const k of ['normal', 'SS_PERFORMANCE', 'MANUAL']) { const r = h.trial(k); if (r) r.checked = k === v; } h.trial(v).dispatchEvent(new FakeEvent('change')); },
    choose: (v) => { for (const k of ['slot', 'now', 'pick']) h.radio(k).checked = k === v; h.radio(v).dispatchEvent(new FakeEvent('change')); },
  };
  return h;
}

// ---------- (1) Trial Reel: v1's rule (canTrialReel), plain English ----------
test('trialOptions: the three choices with their plain words; the account decides, with the same rule as v1', () => {
  const o = X.trialOptions({ accounts: null });
  assert.equal(o.eligible, true, 'accounts not known: offer it (the server refuses and remembers, as in v1)');
  assert.deepEqual(o.options.map((x) => x.value), ['', 'SS_PERFORMANCE', 'MANUAL']);
  assert.equal(o.options[0].title, 'Normal Reel');
  assert.match(o.options[1].sub, /Instagram shows it to your followers if it does well/);
  assert.match(o.options[2].sub, /You share it with your followers yourself, in the Instagram app/);
  assert.match(o.help, /A Trial Reel tests a video with people who do not follow you/);
  assert.match(o.help, /If your account does not have Trial Reels yet, Instagram refuses it and the app tells you/);
  const refused = X.trialOptions({ accounts: { instagram: { status: 'connected', details: { trialReelIneligible: true } } } });
  assert.equal(refused.eligible, false);
  assert.deepEqual(refused.options.map((x) => x.value), ['']);
  assert.match(refused.note, /Instagram refused a Trial Reel on this account before, so this will be a normal Reel/);
  assert.match(refused.note, /Try Trial Reel again/);
  assert.deepEqual(refused.link, { label: 'Open Accounts', href: '#/settings/accounts' });
});

test('trialOptions agrees with v1 canTrialReel for every account shape', () => {
  for (const instagram of [undefined, null, {}, { details: {} }, { details: { trialReelIneligible: true } }, { details: { trialReelIneligible: false } }, { status: 'connected', details: { trialReelIneligibleAt: 'x' } }]) {
    assert.equal(X.trialOptions({ accounts: instagram === undefined ? null : { instagram } }).eligible, canTrialReel(instagram).ok, JSON.stringify(instagram));
  }
});

test('the sheet offers the Trial Reel choice under Where while Instagram is ticked; the default is a normal Reel', async () => {
  const h = open();
  await tick();
  assert.equal(h.doc.getElementById('pub-trial').hidden, false);
  assert.deepEqual(['normal', 'SS_PERFORMANCE', 'MANUAL'].map((v) => h.trial(v).checked), [true, false, false]);
  assert.match(h.text('pub-trial-help'), /A Trial Reel tests a video/);
  h.tickBox('instagram', false);
  assert.equal(h.doc.getElementById('pub-trial').hidden, true, 'no Instagram, no Trial Reel choice');
  h.tickBox('instagram', true);
  assert.equal(h.doc.getElementById('pub-trial').hidden, false);
});

test('a Trial Reel choice goes to the server as instagramTrial; a normal Reel or no Instagram sends none', async () => {
  const a = open();
  await tick();
  a.pickTrial('MANUAL');
  a.primary().click();
  await tick();
  assert.deepEqual(a.sent[0].body, { platforms: ['youtube', 'instagram', 'facebook'], date: '2026-11-06', time: '18:30', instagramTrial: 'MANUAL' });

  const b = open();
  await tick();
  b.pickTrial('SS_PERFORMANCE');
  b.choose('now');
  b.primary().click();
  await tick();
  assert.deepEqual(b.sent[0].body, { platforms: ['youtube', 'instagram', 'facebook'], instagramTrial: 'SS_PERFORMANCE' }, 'Now sends no date, and still the trial');

  const c = open();
  await tick();
  c.pickTrial('SS_PERFORMANCE');
  c.pickTrial('normal');
  c.primary().click();
  await tick();
  assert.equal('instagramTrial' in c.sent[0].body, false, 'normal Reel again');

  const d = open();
  await tick();
  d.pickTrial('MANUAL');
  d.tickBox('instagram', false);
  d.primary().click();
  await tick();
  assert.deepEqual(d.sent[0].body.platforms, ['youtube', 'facebook']);
  assert.equal('instagramTrial' in d.sent[0].body, false, 'a hidden choice is never sent');
});

test('an account that was refused before gets a note and a link, and never a Trial Reel', async () => {
  const h = open({ accounts: { ...CONNECTED, instagram: { status: 'connected', details: { trialReelIneligible: true } } } });
  await tick();
  assert.equal(h.trial('MANUAL'), null);
  assert.match(h.text('pub-trial-note'), /Instagram refused a Trial Reel on this account before/);
  const link = h.q('#pub-trial a');
  assert.deepEqual([link.getAttribute('href'), link.textContent], ['#/settings/accounts', 'Open Accounts']);
  h.primary().click();
  await tick();
  assert.equal('instagramTrial' in h.sent[0].body, false);
});

test('Instagram not connected or not offered: no Trial Reel group', async () => {
  const off = open({ accounts: { ...CONNECTED, instagram: { status: 'expired' } } });
  await tick();
  assert.equal(off.doc.getElementById('pub-trial').hidden, true);
  const none = open({ video: { targetPlatforms: ['youtube'] } });
  await tick();
  assert.equal(none.doc.getElementById('pub-trial'), null, 'no Instagram on this video at all');
  assert.equal(none.doc.getElementById('pub-pf-instagram'), null);
});

// ---------- (2) Make the 90 s version ----------
test('over 90 s with no cut: a Make the 90 s version button sits with the Facebook card; not for a short video or a cut that needs review', async () => {
  const h = open({ video: LONG });
  await tick();
  assert.equal(h.makeBtn().textContent, 'Make the 90 s version');
  assert.equal(h.box('facebook').disabled, true);
  assert.match(h.text('pub-cut-hint'), /Facebook takes Reels of 90 seconds at most/);
  assert.equal(h.doc.getElementById('pub-cut').hidden, false);
  const short = open();
  await tick();
  assert.equal(short.doc.getElementById('pub-cut').hidden, true, 'a short video needs no cut');
  const review = open({ video: { ...LONG, fbReady: true, fbNeedsReview: true } });
  await tick();
  assert.equal(review.doc.getElementById('pub-cut').hidden, true, 'the cut exists: he has to watch it and confirm it on the video page');
  assert.match(review.text('pub-pf-why-facebook'), /made but not confirmed yet/);
});

test('pressing it makes the cut: the button is busy, the job line is inside the sheet, the Facebook card stays off', async () => {
  const h = open({ video: LONG });
  await tick();
  h.makeBtn().click();
  await tick();
  assert.deepEqual(h.cuts, ['v1']);
  assert.equal(h.makeBtn().getAttribute('aria-busy'), 'true');
  assert.equal(h.makeBtn().getAttribute('aria-disabled'), 'true');
  const live = h.q('#pub-cut pp-job-status');
  assert.equal(live.getAttribute('job-id'), 'jfb', 'the line follows the job the server returned (its payload has a renderId, not a contentId)');
  assert.equal(h.sheet.dialog.el.contains(live), true);
  assert.equal(h.text('pub-live'), 'Making the 90 s Facebook version.', 'said through the one status inside the sheet');
  assert.deepEqual(h.said, [], 'not through the page regions: they are inert while a modal is open');
  assert.equal(live.hasAttribute('silent'), true, 'the job line itself stays silent: the sheet speaks once for it');
  assert.equal(h.box('facebook').disabled, true);
  h.makeBtn().click();
  await tick();
  assert.equal(h.cuts.length, 1, 'a second press asks nothing');
  assert.equal(h.jobs.count(), 1);
});

test('when the job is done the sheet looks again: a cut that needs review says so, a confirmed cut turns Facebook on', async () => {
  const a = open({ video: LONG });
  await tick();
  a.makeBtn().click();
  await tick();
  a.jobs.emit({ type: 'change', started: [], finished: [{ id: 'other', status: 'succeeded' }] });
  await tick();
  assert.deepEqual(a.loads, [], 'another job is not ours');
  a.jobs.emit({ type: 'change', started: [], finished: [{ id: 'jfb', type: 'content.fb_version', status: 'succeeded', error: '' }] });
  await tick();
  assert.deepEqual(a.loads, ['v1']);
  assert.match(a.text('pub-pf-why-facebook'), /made but not confirmed yet/);
  assert.equal(a.box('facebook').disabled, true);
  assert.equal(a.doc.getElementById('pub-cut').hidden, true, 'nothing more to make');
  assert.equal(a.jobs.count(), 0, 'it stopped listening');

  const b = open({ video: LONG, media: { durationS: 136, fbReady: true, fbNeedsReview: false } });
  await tick();
  b.makeBtn().click();
  await tick();
  b.jobs.emit({ type: 'change', started: [], finished: [{ id: 'jfb', status: 'succeeded' }] });
  await tick();
  assert.deepEqual([b.box('facebook').disabled, b.box('facebook').checked], [false, true], 'a ready, confirmed cut: Facebook is offered and ticked');
  assert.equal(b.text('pub-pf-why-facebook'), '');
  b.primary().click();
  await tick();
  assert.deepEqual(b.sent[0].body.platforms, ['youtube', 'instagram', 'facebook']);
});

test('a job that finished before the poller ever saw it is found by one lookup on the first tick that does not list it', async () => {
  const done = open({ video: LONG, jobStatus: 'succeeded' });
  await tick();
  done.makeBtn().click();
  await tick();
  assert.equal(done.polls.length, 1, 'the poller is asked for a look at once, not at its next slow tick');
  done.jobs.emit({ type: 'tick', jobs: [{ id: 'jfb', type: 'content.fb_version', status: 'running', contentId: null, error: '' }], active: 1 });
  await tick();
  assert.deepEqual(done.looks, [], 'still listed as running: nothing to look up');
  done.jobs.emit({ type: 'tick', jobs: [], active: 0 });
  await tick();
  assert.deepEqual(done.looks, ['jfb']);
  assert.deepEqual(done.loads, ['v1'], 'it succeeded: look at the video again');
  assert.equal(done.jobs.count(), 0);

  const busy = open({ video: LONG, jobStatus: 'running' });
  await tick();
  busy.makeBtn().click();
  await tick();
  busy.jobs.emit({ type: 'tick', jobs: [], active: 0 });
  await tick();
  assert.deepEqual([busy.looks, busy.loads, busy.jobs.count()], [['jfb'], [], 1], 'a lookup that says it is still running changes nothing');
  assert.equal(busy.makeBtn().getAttribute('aria-busy'), 'true');
});

test('a failed job puts the button back with a visible message; so does a refusal from the server', async () => {
  const a = open({ video: LONG });
  await tick();
  a.makeBtn().click();
  await tick();
  a.jobs.emit({ type: 'change', started: [], finished: [{ id: 'jfb', status: 'failed', error: 'ffmpeg exited 1' }] });
  await tick();
  assert.equal(a.makeBtn().getAttribute('aria-busy'), null);
  assert.equal(a.makeBtn().getAttribute('aria-disabled'), null);
  assert.equal(a.makeBtn().textContent, 'Make the 90 s version');
  assert.equal(a.text('pub-cut-err'), 'The 90 s version could not be made. Try again.');
  assert.equal(a.doc.getElementById('pub-cut-err').hidden, false);
  assert.equal(a.text('pub-live'), 'The 90 s version could not be made. Try again.', 'said inside the sheet');
  assert.deepEqual(a.said, []);

  const laptop = Object.assign(new Error('Do this on the laptop.'), { code: 'laptop_only', status: 403 });
  const b = open({ video: LONG, cutError: laptop });
  await tick();
  b.makeBtn().click();
  await tick();
  assert.equal(b.text('pub-cut-err'), 'Do this on the laptop.', 'the phone cannot make it: the server says so in plain words');
  assert.equal(b.makeBtn().getAttribute('aria-busy'), null);
  assert.deepEqual(b.loads, [], 'a 403 changes nothing about the video');

  const conflict = Object.assign(new Error('Facebook version already exists for this render, check QC for the result.'), { status: 409 });
  const c = open({ video: LONG, cutError: conflict });
  await tick();
  c.makeBtn().click();
  await tick();
  assert.deepEqual(c.loads, ['v1'], 'a 409 means the facts were old: look again');
  assert.match(c.text('pub-pf-why-facebook'), /made but not confirmed yet/);
});

test('closing the sheet stops listening to the job; a publish to the other platforms works while the cut is being made', async () => {
  const h = open({ video: LONG });
  await tick();
  h.makeBtn().click();
  await tick();
  h.primary().click(); // YouTube and Instagram go now; Facebook waits for the cut
  const result = await h.sheet.closed;
  assert.deepEqual(h.sent[0].body.platforms, ['youtube', 'instagram']);
  assert.deepEqual(result, { mode: 'scheduled', postIds: ['pa'] });
  assert.equal(h.jobs.count(), 0);
  assert.equal(h.viewport.fns.size, 0);
});

// ---------- ONE status inside the modal: the page's polite region is inert while a dialog is open, so the sheet speaks for itself ----------
/** Records every write to the sheet's status, so "said once per change" can be seen. */
function watchStatus(h) {
  const el = h.doc.getElementById('pub-live');
  const writes = [];
  let value = el.textContent;
  Object.defineProperty(el, 'textContent', { get: () => value, set: (v) => { writes.push(v); value = v; } });
  return writes;
}

test('the sheet has exactly ONE live element of its own: a role=status inside the dialog, empty at first, gone with the sheet', async () => {
  const h = open({ video: LONG });
  await tick();
  const mine = h.sheet.dialog.el.querySelectorAll('[role="status"], [role="alert"], [role="log"], [aria-live]');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].id, 'pub-live');
  assert.equal(mine[0].getAttribute('role'), 'status');
  assert.equal(mine[0].textContent, '');
  assert.equal(h.doc.querySelectorAll('[aria-live]').length, 2, 'the page still has its own two regions, untouched');
  h.cancel().click();
  assert.equal(h.doc.querySelectorAll('[role="status"]').length, 0, 'it is removed with the sheet');
});

test('each state of the 90 s cut is spoken once, in order: making, then (needs review | ready | failed); nothing goes to the page regions', async () => {
  const review = open({ video: LONG });
  await tick();
  const w1 = watchStatus(review);
  review.makeBtn().click();
  await tick();
  review.jobs.emit({ type: 'tick', jobs: [{ id: 'jfb', type: 'content.fb_version', status: 'running', contentId: null, error: '' }], active: 1 });
  review.jobs.emit({ type: 'tick', jobs: [{ id: 'jfb', type: 'content.fb_version', status: 'running', contentId: null, error: '' }], active: 1 });
  await tick();
  review.jobs.emit({ type: 'change', started: [], finished: [{ id: 'jfb', status: 'succeeded' }] });
  await tick();
  assert.deepEqual(w1, ['Making the 90 s Facebook version.', 'The 90 s Facebook version is made but not confirmed yet. Watch it next to the video and press "Facebook version looks good" first.'], 'two ticks of a running job say nothing more');
  assert.deepEqual(review.said, []);

  const ready = open({ video: LONG, media: { durationS: 136, fbReady: true, fbNeedsReview: false } });
  await tick();
  const w2 = watchStatus(ready);
  ready.makeBtn().click();
  await tick();
  ready.jobs.emit({ type: 'change', started: [], finished: [{ id: 'jfb', status: 'succeeded' }] });
  await tick();
  assert.deepEqual(w2, ['Making the 90 s Facebook version.', 'The 90 s Facebook version is ready. Facebook is on.']);

  const failed = open({ video: LONG });
  await tick();
  const w3 = watchStatus(failed);
  failed.makeBtn().click();
  await tick();
  failed.jobs.emit({ type: 'change', started: [], finished: [{ id: 'jfb', status: 'failed', error: 'ffmpeg exited 1' }] });
  await tick();
  failed.makeBtn().click();
  await tick();
  assert.deepEqual(w3, ['Making the 90 s Facebook version.', 'The 90 s version could not be made. Try again.', 'Making the 90 s Facebook version.'], 'a second try says "making" again, because the last thing said was the failure');
});

test('a refusal from the server is spoken inside the sheet too, once', async () => {
  const h = open({ video: LONG, cutError: Object.assign(new Error('Do this on the laptop.'), { code: 'laptop_only', status: 403 }), hostname: 'localhost' });
  await tick();
  const writes = watchStatus(h);
  h.makeBtn().click();
  await tick();
  assert.deepEqual(writes, ['Do this on the laptop.']);
  assert.deepEqual(h.said, []);
});

test('the upload lines after Now speak through the same status, and the status survives the swap to the progress view', async () => {
  const h = open();
  await tick();
  h.choose('now');
  h.primary().click();
  await tick();
  assert.equal(h.text('pub-live'), 'Publishing started');
  assert.equal(h.sheet.dialog.el.contains(h.doc.getElementById('pub-live')), true);
  assert.equal(h.q('pp-job-status').getAttribute('status-id'), 'pub-live');
  assert.equal(h.doc.querySelectorAll('[role="status"]').length, 1, 'still one');
  assert.deepEqual(h.said, []);
});

// ---------- the host flag: on a phone the 90 s button is off up front (the server would refuse it after the press) ----------
test('on a phone the Make the 90 s version button is off with the visible reason "Only on the laptop", and a press does nothing', async () => {
  for (const over of [{ laptop: false }, { hostname: '192.168.1.5' }, { hostname: 'laptop.tail1234.ts.net' }, { hostname: '' }, { laptop: false, hostname: 'localhost' }]) {
    const h = open({ video: LONG, ...over });
    await tick();
    assert.equal(h.makeBtn().getAttribute('aria-disabled'), 'true', JSON.stringify(over));
    const why = h.doc.getElementById(h.makeBtn().getAttribute('aria-describedby'));
    assert.equal(why.textContent, 'Only on the laptop', 'the reason is visible text linked to the button');
    assert.equal(why.hidden, false);
    h.makeBtn().click();
    await tick();
    assert.deepEqual(h.cuts, [], JSON.stringify(over));
    assert.equal(h.jobs.count(), 0);
    assert.equal(h.makeBtn().getAttribute('aria-busy'), null);
  }
});

test('on the laptop the button works: the flag, localhost, 127.0.0.1, or no host known; the flag beats the host', async () => {
  for (const over of [{ laptop: true }, { hostname: 'localhost' }, { hostname: '127.0.0.1' }, {}, { laptop: true, hostname: '192.168.1.5' }]) {
    const h = open({ video: LONG, ...over });
    await tick();
    assert.equal(h.makeBtn().getAttribute('aria-disabled'), null, JSON.stringify(over));
    assert.equal(h.makeBtn().getAttribute('aria-describedby'), null);
    assert.equal(h.doc.getElementById('pub-cut-why'), null, 'no reason on the laptop');
    h.makeBtn().click();
    await tick();
    assert.deepEqual(h.cuts, ['v1'], JSON.stringify(over));
  }
});

test('the server refusal stays as the fallback: a laptop-looking page that the server calls a phone still shows its words', async () => {
  const refusal = Object.assign(new Error('Do this on the laptop.'), { code: 'laptop_only', status: 403 });
  const h = open({ video: LONG, hostname: 'localhost', cutError: refusal });
  await tick();
  h.makeBtn().click();
  await tick();
  assert.equal(h.text('pub-cut-err'), 'Do this on the laptop.');
  assert.equal(h.makeBtn().getAttribute('aria-disabled'), null, 'he can press again');
});

// ---------- the Publish button waits or explains ----------
test('publishWait: nothing can go out while every card is off; the words say why (or that the cut is being made)', () => {
  const fb = { key: 'facebook', disabled: true, reason: 'x', fix: 'make' };
  const ig = { key: 'instagram', disabled: true, reason: 'Not connected', fix: null };
  assert.deepEqual(X.publishWait({ choices: [fb, ig], making: false }), { blocked: true, reason: 'Nothing can be published yet. See the reasons above.' });
  assert.deepEqual(X.publishWait({ choices: [fb, ig], making: true }), { blocked: true, reason: 'Waiting for the 90 s Facebook version…' });
  assert.deepEqual(X.publishWait({ choices: [fb, { ...ig, disabled: false }], making: false }), { blocked: false, reason: '' });
  assert.deepEqual(X.publishWait({ choices: [], making: false }), { blocked: false, reason: '' });
});

test('the Publish button is off with a visible reason while every card is off, and wakes when the cut turns Facebook on', async () => {
  const h = open({ video: { ...LONG, targetPlatforms: ['instagram'] }, accounts: { ...CONNECTED, instagram: { status: 'expired' } }, media: { durationS: 136, fbReady: true, fbNeedsReview: false } });
  await tick();
  assert.equal(h.primary().getAttribute('aria-disabled'), 'true');
  assert.equal(h.text('pub-status'), 'Nothing can be published yet. See the reasons above.');
  h.primary().click();
  await tick();
  assert.deepEqual(h.sent, [], 'a press while it is off sends nothing');
  h.makeBtn().click();
  await tick();
  assert.equal(h.text('pub-status'), 'Waiting for the 90 s Facebook version…');
  assert.equal(h.primary().getAttribute('aria-disabled'), 'true');
  h.jobs.emit({ type: 'change', started: [], finished: [{ id: 'jfb', status: 'succeeded' }] });
  await tick();
  assert.equal(h.primary().getAttribute('aria-disabled'), null, 'Facebook is on: the button wakes');
  assert.equal(h.text('pub-status'), '');
  assert.equal(h.box('facebook').checked, true);
});

// ---------- (3) the phone ----------
test('phone: the body carries the safe-area and scroll-room class, the footer buttons share one class, the make button is a dialog button (44 px)', async () => {
  const h = open({ video: LONG });
  await tick();
  assert.equal(h.sheet.dialog.bodyEl.classList.contains('pp-publish__body'), true);
  for (const b of [h.primary(), h.cancel()]) assert.equal(b.classList.contains('pp-publish__btn'), true);
  for (const cls of ['pp-dialog__btn', 'pp-publish__cutbtn']) assert.equal(h.makeBtn().classList.contains(cls), true, cls);
});

test('keyboard: when the keyboard opens (the visual viewport resizes) the focused field is scrolled to the middle of the sheet; the listener goes when it closes', async () => {
  const h = open();
  await tick();
  h.choose('pick');
  const date = h.doc.getElementById('pub-date');
  const calls = [];
  date.scrollIntoView = (o) => calls.push(o);
  date.focus();
  assert.equal(h.viewport.fns.size, 1);
  h.viewport.resize();
  assert.deepEqual(calls, [{ block: 'center', behavior: 'auto' }]);
  h.primary().focus();
  const before = calls.length;
  h.viewport.resize();
  assert.equal(calls.length, before, 'a button is not scrolled');
  h.cancel().click();
  assert.equal(h.viewport.fns.size, 0);
});

test('phone styles: a wide Publish button, scroll room above the footer, and the safe area on the sides (publish.css)', () => {
  const css = fs.readFileSync(new URL('../public/v2/css/components/publish.css', import.meta.url), 'utf8');
  assert.match(css, /\.pp-dialog__body\.pp-publish__body\s*\{[^}]*scroll-padding-block:/);
  assert.match(css, /env\(safe-area-inset-left\)/);
  assert.match(css, /env\(safe-area-inset-right\)/);
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.pp-publish__btn\[data-dialog-role="primary"\]\s*\{[^}]*flex:\s*1 1 auto/, 'the Publish button takes the width: one thumb, either side');
  assert.match(phone, /\.pp-publish__cutbtn\s*\{[^}]*justify-self:\s*stretch/);
});
