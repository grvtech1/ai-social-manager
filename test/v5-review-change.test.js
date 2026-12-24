// UI3 step 4 (F3): "Change something" on the Review screen. Three rows: the words, the pictures or the video, reject. The panel changes nothing
// until a row is chosen; Reject is the Post screen's own flow (reason box, off while jobs run). Only for a video in review or approved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { changeBody, changePanel } from '../public/v5/features/review/change.view.js';
import { mountChange } from '../public/v5/features/review/change.controller.js';
import { CHANGE } from '../public/v5/strings/en.change.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { madeKind } from '../public/v5/features/review/change.model.js';
import { decide as D } from '../public/v5/strings/en.decide.js';
import { videoChoices } from '../public/v5/features/post/decide.model.js';
import { IDLE } from '../public/v5/features/post/decide.flow.js';
import { standIn, detailOf, ID } from './v5-post-decide-standin.mjs';

const NOW = Date.parse('2026-12-07T04:30:00Z');
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
globalThis.document ??= { activeElement: null };

const modelOf = (detail) => reviewModel(detail, { now: NOW, tz: 'Asia/Kolkata' });
const screen = (detail) => String(reviewView(modelOf(detail), { slots: [] }));
const recording = (state) => ({ ...detailOf({ state }), version: { id: 'v2', version_no: 3, package: { generation: { method: 'manual', provider: 'recording' } } } });

// ---- the markup ----
test('the button is drawn for a video in review or approved, and for no other kind', () => {
  for (const state of ['review_required', 'approved']) {
    const m = screen(detailOf({ state }));
    assert.match(m, /data-change-panel/);
    assert.match(m, /<button type="button" class="btn rv-change-open" data-change="open" aria-expanded="false" aria-controls="rv-change-body">Change something<\/button>/);
    assert.match(m, /id="rv-change-body"[^>]*hidden/, 'closed: nothing of the panel shows');
  }
  assert.doesNotMatch(screen(detailOf({ state: 'rejected' })), /data-change/);
  assert.doesNotMatch(screen(detailOf({ state: 'cancelled' })), /data-change/);
  assert.doesNotMatch(screen(detailOf({ state: 'scripted' })), /data-change/);
  assert.doesNotMatch(screen(detailOf({ state: 'scheduled', posts: [{ platform: 'youtube', state: 'scheduled' }] })), /data-change/);
});

test('Check again, Make the video again and the way on stay where they were', () => {
  const review = screen(detailOf());
  assert.match(review, /data-remake-panel/);
  assert.match(review, /Need another look\?/);
  const approved = screen(detailOf({ state: 'approved' }));
  assert.match(approved, /href="#\/post\/vid-9">Open the Post screen|class="btn" href="#\/post\/vid-9"/);
});

test('the panel body: the three rows, the footer and Close, with the plan\'s words', () => {
  const m = modelOf(detailOf());
  const body = String(changeBody({ id: m.id, workshop: m.workshop, choices: videoChoices(detailOf()), state: { ...IDLE, jobs: 'idle' } }));
  assert.match(body, /What do you want to change\?/);
  assert.match(body, /The words/);
  assert.match(body, /Change a line of the script\./);
  assert.match(body, /The pictures or the video/);
  assert.match(body, /Change the looks, shots or cuts\./);
  assert.match(body, /Reject it/);
  assert.match(body, /Say why\. It will not be posted\./);
  assert.match(body, /A change makes a new version, so you check it again\. You are asked before anything is taken back\./);
  assert.match(body, /data-change="close"[^>]*>Close</);
});

test('the words lead to the Script screen; the pictures or the video to Make, or to Edit for a recording', () => {
  const make = modelOf(detailOf());
  const rows = (m, d) => String(changeBody({ id: m.id, workshop: m.workshop, choices: videoChoices(d), state: { ...IDLE, jobs: 'idle' } }));
  assert.match(rows(make, detailOf()), /<a class="rv-ch-row" href="#\/script\/vid-9"/);
  assert.match(rows(make, detailOf()), /<a class="rv-ch-row" href="#\/make\/vid-9"/);
  const rec = modelOf(recording('review_required'));
  assert.equal(rec.workshop, 'edit');
  assert.match(rows(rec, recording('review_required')), /<a class="rv-ch-row" href="#\/edit\/vid-9"/);
  assert.doesNotMatch(rows(rec, recording('review_required')), /#\/make\//);
});

test('the id is escaped in the links', () => {
  const body = String(changeBody({ id: 'a"b<c', workshop: 'make', choices: videoChoices(detailOf()), state: { ...IDLE, jobs: 'idle' } }));
  assert.doesNotMatch(body, /a"b<c/);
});

test('Reject is a row only where the Post screen offers it: a video in review, not an approved one (the server moves approved to scripted, not rejected)', () => {
  const body = (state) => String(changeBody({ id: ID, workshop: 'make', choices: videoChoices(detailOf({ state })), state: { ...IDLE, jobs: 'idle' } }));
  assert.match(body('review_required'), /data-pd="reject"/);
  assert.doesNotMatch(body('approved'), /data-pd="reject"|Reject it/);
});

test('the words are simple English: no code words, no Hinglish, short sentences', () => {
  const all = JSON.stringify(CHANGE);
  assert.doesNotMatch(all, /api|json|http|\/|_|\bid\b/i);
  for (const sentence of all.split(/[.?!]/)) assert.ok(sentence.split(/\s+/).length <= 20, sentence);
  assert.equal(changePanel().toString().includes('style='), false);
});

// ---- the behaviour, on a stand-in page ----
function place(name, log) {
  let markup = '';
  let typed = '';
  const tags = () => [...markup.matchAll(/<(\w+)([^>]*)>/g)].map((m) => m[2]);
  const hit = (sel, t) => {
    const attr = /^\[([\w-]+)(?:="([\w-]+)")?\]$/.exec(sel);
    if (attr) return attr[2] ? t.includes(`${attr[1]}="${attr[2]}"`) : new RegExp(`\\b${attr[1]}\\b`).test(t);
    if (sel.startsWith('#')) return t.includes(`id="${sel.slice(1)}"`);
    if (sel.startsWith('.')) return new RegExp(`class="[^"]*\\b${sel.slice(1)}\\b`).test(t);
    return false;
  };
  // An element as the browser gives it: its id and data-* from the markup, and focus() really moves document.activeElement.
  const element = (t, sel) => {
    const el = {
      owner: name,
      id: /\bid="([^"]*)"/.exec(t)?.[1] ?? '',
      dataset: Object.fromEntries([...t.matchAll(/\bdata-([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? ''])),
      disabled: /\sdisabled\b/.test(t),
      value: typed,
      closest: () => null,
      ownerDocument: globalThis.document,
      focus: () => { globalThis.document.activeElement = el; log.push(`${name} ${sel}`); },
    };
    return el;
  };
  const self = {
    hidden: true,
    ownerDocument: globalThis.document,
    type: (text) => { typed = text; },
    get innerHTML() { return markup; },
    // Replacing the markup removes the focused element: the focus falls to the page, as in a browser.
    set innerHTML(v) { markup = String(v); if (globalThis.document.activeElement?.owner === name) globalThis.document.activeElement = null; },
    contains: (el) => Boolean(el) && el.owner === name,
    focus: () => { globalThis.document.activeElement = self; log.push(name); },
    setAttribute(k, v) { this[`attr_${k}`] = v; },
    querySelector: (sel) => { const t = tags().find((x) => hit(sel, x)); return t === undefined ? null : element(t, sel); },
  };
  return self;
}

async function setup(start = {}, { blocked = () => '', detail: given } = {}) {
  const log = [];
  globalThis.document.activeElement = null;
  const s = standIn(start);
  if (given) s.set(given);
  await s.read();
  const calls = [];
  const api = async (method, path, body) => {
    if (method === 'GET' && path === `/api/content/${ID}`) { await s.read(); return s.detail(); }
    calls.push({ method, path, body });
    return s.api(method, path, body);
  };
  const body = place('body', log);
  const opener = place('opener', log);
  const listeners = [];
  const panel = {
    inert: false,
    ownerDocument: globalThis.document,
    querySelector: (sel) => (sel === '[data-change-body]' ? body : sel === '[data-change="open"]' ? opener : null),
    addEventListener: (type, fn, { signal } = {}) => {
      listeners.push({ type, fn });
      signal?.addEventListener('abort', () => { const i = listeners.findIndex((l) => l.fn === fn); if (i >= 0) listeners.splice(i, 1); });
    },
  };
  const busy = [];
  const reloads = [];
  const done = [];
  const model = modelOf(s.detail());
  const handle = mountChange(panel, { detail: s.detail(), model, api, reload: (...a) => { reloads.push(a); }, onDone: (text) => done.push(text), blocked, onBusy: (v) => busy.push(v) });
  const emit = (type, ev) => Promise.all(listeners.filter((l) => l.type === type).map((l) => l.fn(ev)));
  const on = (attr, value = '', more = {}) => ({ dataset: { [attr.slice(5)]: value }, closest(sel) { return sel.includes(attr) ? this : null; }, ...more });
  const click = (attr, value) => emit('click', { target: on(attr, value) });
  const type = (text) => { body.type(text); return emit('input', { target: { id: 'pd-why', value: text } }); };
  return { s, handle, body, opener, panel, log, busy, reloads, done, emit, click, type, writes: () => s.writes(), listeners };
}

test('opening shows the panel, moves the focus into it and sends nothing; the jobs are only read', async () => {
  const t = await setup();
  assert.equal(t.body.hidden, true);
  await t.click('data-change', 'open');
  await tick();
  assert.equal(t.body.hidden, false);
  assert.equal(t.opener['attr_aria-expanded'], 'true');
  assert.ok(t.log.some((l) => /^body/.test(l)), `focus went into the panel: ${t.log}`);
  assert.equal(t.writes().length, 0);
  assert.ok(t.s.jobReads.length >= 1);
  assert.match(t.body.innerHTML, /rv-ch-row/);
  assert.doesNotMatch(t.body.innerHTML, /<textarea/, 'no question until a row is chosen');
});

test('Close and Escape shut the panel and give the focus back to the button; nothing was sent', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  t.log.length = 0;
  await t.click('data-change', 'close');
  assert.equal(t.body.hidden, true);
  assert.deepEqual(t.log, ['opener']);
  await t.click('data-change', 'open');
  await tick();
  t.log.length = 0;
  const ev = { key: 'Escape', target: { closest: () => null }, preventDefault() { this.stopped = true; } };
  await t.emit('keydown', ev);
  assert.equal(t.body.hidden, true);
  assert.deepEqual(t.log, ['opener']);
  assert.equal(ev.stopped, true);
  assert.equal(t.writes().length, 0);
});

test('Reject asks for a reason first; an empty reason sends nothing; a reason sends one reject and the page reads again', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  assert.match(t.body.innerHTML, /<textarea[^>]*id="pd-why"/);
  assert.match(t.body.innerHTML, new RegExp(D.reject.title));
  await t.click('data-pd', 'go');
  assert.match(t.body.innerHTML, new RegExp(D.reject.need));
  assert.equal(t.writes().length, 0);
  await t.type('Too slow at the start');
  await t.click('data-pd', 'go');
  assert.deepEqual(t.writes().map((c) => [c.method, c.path, c.body]), [['POST', `/api/content/${ID}/reject`, { reason: 'Too slow at the start' }]]);
  assert.equal(t.s.detail().item.state, 'rejected');
  assert.equal(t.reloads.length, 1, 'the screen is drawn again from the new reading');
});

test('Keep it closes the question and sends nothing', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.click('data-pd', 'no');
  assert.doesNotMatch(t.body.innerHTML, /<textarea/);
  assert.equal(t.writes().length, 0);
  assert.equal(t.reloads.length, 0);
});

test('Escape closes an open question first (the panel stays), the next Escape closes the panel', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  const esc = () => ({ key: 'Escape', target: { closest: () => ({}) }, preventDefault() {} });
  await t.emit('keydown', esc());
  assert.doesNotMatch(t.body.innerHTML, /<textarea/);
  assert.equal(t.body.hidden, false);
  await t.emit('keydown', esc());
  assert.equal(t.body.hidden, true);
  assert.equal(t.writes().length, 0);
});

test('Reject is off while a job of this video runs: the row is disabled, the sentence says why, a press sends nothing', async () => {
  const t = await setup();
  t.s.control.jobs = [{ status: 'running', payload: { contentId: ID } }];
  await t.click('data-change', 'open');
  await tick();
  assert.match(t.body.innerHTML, /data-pd="reject"[^>]*disabled/);
  assert.match(t.body.innerHTML, new RegExp(D.jobs.busy.slice(0, 30)));
  await t.click('data-pd', 'reject');
  assert.doesNotMatch(t.body.innerHTML, /<textarea/);
  assert.equal(t.writes().length, 0);
});

test('Reject is off when the app cannot say whether it is working', async () => {
  const t = await setup();
  t.s.control.jobsDown = true;
  await t.click('data-change', 'open');
  await tick();
  assert.match(t.body.innerHTML, /data-pd="reject"[^>]*disabled/);
  assert.match(t.body.innerHTML, new RegExp(D.jobs.unknown.slice(0, 30)));
});

test('a job that starts after the question opened: Send checks again and sends nothing', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.type('Wrong tone');
  t.s.control.jobs = [{ status: 'queued', payload: { contentId: ID } }];
  await t.click('data-pd', 'go');
  assert.equal(t.writes().length, 0);
  assert.match(t.body.innerHTML, new RegExp(D.jobs.busy.slice(0, 30)));
});

test('another change on the screen (the OK on its way, work running) holds Reject back, in the Post screen\'s words', async () => {
  const t = await setup({}, { blocked: () => 'Wait for the work on this video to finish before approving it.' });
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  assert.match(t.body.innerHTML, new RegExp(D.busyElsewhere.slice(0, 30)));
  assert.equal(t.writes().length, 0);
  assert.doesNotMatch(t.body.innerHTML, /<textarea/);
});

test('while the OK is on its way the panel is inert and blocked; the reject in flight tells the page to hold the other boxes and says so itself', async () => {
  const t = await setup();
  t.handle.onBusy(true);
  assert.equal(t.panel.inert, true);
  t.handle.onBusy(false);
  assert.equal(t.panel.inert, false);
  let release;
  t.s.control.slow = new Promise((r) => { release = r; });
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.type('Wrong');
  const sending = t.click('data-pd', 'go');
  await tick();
  assert.deepEqual(t.busy, [true]);
  assert.equal(t.handle.blocked(), D.busyElsewhere);
  release();
  await sending;
  assert.deepEqual(t.busy, [true, false]);
  assert.equal(t.handle.blocked(), '');
});

test('the server says no (a 409): its words show, the question closes, nothing is sent again', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.type('Wrong');
  t.s.control.refuse = new t.s.Refused('Cannot move content from "approved" to "rejected"', 'Refresh the page.');
  await t.click('data-pd', 'go');
  assert.equal(t.writes().length, 1);
  assert.match(t.body.innerHTML, /Cannot move content/);
  assert.equal(t.reloads.length, 0, 'the screen stays: it did not change');
});

test('a lost reply: the app reads again and, if it shows no change, says it may still go through', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.type('Wrong');
  t.s.control.lost = true;
  await t.click('data-pd', 'go');
  assert.equal(t.writes().length, 1);
  assert.match(t.body.innerHTML, new RegExp(D.maybe.slice(0, 30)));
});

test('the handle cleans up its listeners; a missing panel mounts nothing', async () => {
  const t = await setup();
  assert.ok(t.listeners.length > 0);
  t.handle.cleanup();
  assert.equal(t.listeners.length, 0);
  assert.equal(mountChange(null, { detail: detailOf(), model: modelOf(detailOf()), api: async () => ({}), reload: () => {} }), null);
});

// ---- review fixes: focus, the kind of video, the done text, old errors ----
test('H1: the focus stays inside the panel when the job list arrives and the panel is drawn again', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  const active = globalThis.document.activeElement;
  assert.ok(active && t.body.contains(active), 'the focus is in the panel, not on the page');
  assert.equal(active.dataset.row, 'words');
});

test('H1: a redraw keeps the focus on the reason box and on the row that was pressed', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.type('Slow');
  t.body.querySelector('#pd-why').focus();
  await t.s.api('GET', '/api/jobs?status=queued');
  t.s.control.jobs = [{ status: 'running', payload: { contentId: ID } }];
  await t.click('data-pd', 'go'); // a job began: the question closes and says why
  assert.equal(t.writes().length, 0);
  const active = globalThis.document.activeElement;
  assert.ok(active && t.body.contains(active), 'the focus did not fall to the page');
});

const withVersion = (version) => ({ version: { id: 'v2', version_no: 3, ...version } });
const KINDS = [
  ['script', {}, { rows: ['#/script/vid-9', '#/make/vid-9'] }],
  ['recording', withVersion({ package: { generation: { method: 'manual', provider: 'recording' } } }), { rows: ['#/edit/vid-9'], not: ['#/script/', '#/make/'] }],
  ['imported', withVersion({ created_by: 'import' }), { rows: [], sentence: REMAKE.imported }],
  ['animated', withVersion({ package: { presenter: { mode: 'animated' } } }), { rows: [], sentence: REMAKE.animated }],
];

test('M1: the rows are true for each kind of video: made from a script, from a recording, brought in, animated', async () => {
  for (const [name, given, want] of KINDS) {
    for (const state of ['review_required', 'approved']) {
      const t = await setup({ state }, { detail: given });
      await t.click('data-change', 'open');
      await tick();
      const html = t.body.innerHTML;
      const links = [...html.matchAll(/<a class="rv-ch-row"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
      assert.deepEqual([...new Set(links)], want.rows, `${name} ${state}`);
      for (const bad of want.not ?? []) assert.ok(!html.includes(bad), `${name} has no ${bad}`);
      if (want.sentence) assert.ok(html.includes(want.sentence.replace(/'/g, '&#39;')) || html.includes(want.sentence), `${name} says ${want.sentence}`);
      else assert.ok(!html.includes(REMAKE.imported) && !html.includes(REMAKE.animated), name);
      assert.equal(/data-pd="reject"/.test(html), state === 'review_required', `${name} ${state}: Reject only for a video in review`);
    }
  }
});

test('M1: a recording\'s words row is about the Edit screen, and the made kinds are told apart by the remake rules', () => {
  const rec = recording('review_required');
  assert.equal(madeKind(rec, 'edit'), 'recording');
  assert.equal(madeKind(detailOf(), 'make'), 'script');
  assert.equal(madeKind({ ...detailOf(), ...withVersion({ created_by: 'import' }) }, 'make'), 'imported');
  assert.equal(madeKind({ ...detailOf(), ...withVersion({ package: { presenter: { mode: 'animated' } } }) }, 'make'), 'animated');
  const body = String(changeBody({ id: ID, workshop: 'edit', made: 'recording', choices: videoChoices(rec), state: { ...IDLE, jobs: 'idle' } }));
  assert.ok(body.includes(CHANGE.wordsEdit));
  assert.ok(!body.includes(CHANGE.words.say));
});

test('M2: a rejected video hands its done text (with the note about posts that may be out) to the page before the page is read again', async () => {
  const t = await setup({ posts: [{ platform: 'youtube', state: 'uploading' }] });
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.type('Wrong tone');
  await t.click('data-pd', 'go');
  assert.equal(t.done.length, 1);
  assert.ok(t.done[0].startsWith(D.reject.done), t.done[0]);
  assert.match(t.done[0], /YouTube may already have it/);
  assert.equal(t.reloads.length, 1);
});

test('M2: the stopped screen shows that text where focus can go: a status line with tabindex -1', () => {
  const m = modelOf(detailOf({ state: 'rejected' }));
  const withText = String(reviewView(m, { slots: [], notice: 'This video is rejected.' }));
  assert.match(withText, /<p class="rv-note" id="rv-notice" role="status" tabindex="-1">This video is rejected\.<\/p>/);
  assert.doesNotMatch(String(reviewView(m, { slots: [] })), /rv-notice/);
});

test('L3: an old error does not come back when the panel is closed and opened again', async () => {
  const t = await setup();
  await t.click('data-change', 'open');
  await tick();
  await t.click('data-pd', 'reject');
  await t.type('Wrong');
  t.s.control.refuse = new t.s.Refused('Cannot move content from "approved" to "rejected"', '');
  await t.click('data-pd', 'go');
  assert.match(t.body.innerHTML, /Cannot move content/);
  await t.click('data-change', 'close');
  await t.click('data-change', 'open');
  await tick();
  assert.doesNotMatch(t.body.innerHTML, /Cannot move content/);
  assert.doesNotMatch(t.body.innerHTML, /<textarea/);
});
