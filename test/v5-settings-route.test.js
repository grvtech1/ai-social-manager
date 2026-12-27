// App v5 (UI3 Settings fix round, F2, F3, F4, F8, B-2, B-5): the browser side of the Settings screen, run against small stand-in elements
// (no browser, no network). What this proves: reading a control, the switch, typing -> parse -> error -> store, Save/Discard/Retry, deep link,
// focus after a refusal, the mixed save result, typing while a save runs, one request at a time, a page that turns read-only, a late answer after
// the page was left, and that leaving removes every listener. What it cannot prove: real focus, real layout, the real confirm box.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';

globalThis.document ??= { querySelector: () => null }; // the shared API client reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { rawOf, flipSwitch, showError, reveal } = await import('../public/v5/features/settings/settings.dom.js');
const { defOf } = await import('../public/v5/features/settings/settings.model.js');
const { settings: W } = await import('../public/v5/strings/en.settings.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 8; i += 1) await tick(); };

// ---------- stand-in elements ----------
function node(extra = {}) {
  const attrs = new Map();
  const n = {
    hidden: false, open: false, dataset: {}, textContent: '', value: '', parentElement: null, focusCount: 0, attrs,
    classList: { on: false, toggle(_, on) { this.on = on; } },
    setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: (k) => attrs.get(k) ?? null, removeAttribute: (k) => attrs.delete(k),
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, on: {},
    addEventListener: (type, fn) => { n.on[type] = fn; },
    focus() { n.focusCount += 1; n.doc.activeElement = n; },
    ...extra,
  };
  return n;
}

/** A field's box: the control inside it, its error line and (for a colour) its hex. `kind` decides what rawOf reads. */
function box(doc, path, kind, { value = '', checked = null, picks = [], on = false, panel = null } = {}) {
  const word = node({ doc });
  const control = node({ doc, value });
  if (kind === 'switch') { control.setAttribute('aria-checked', on ? 'true' : 'false'); control.querySelector = (sel) => (sel === '.tg-w' ? word : null); }
  const err = node({ doc, hidden: true });
  const b = node({ doc, dataset: { path, kind } });
  b.control = control; b.err = err; b.word = word;
  b.querySelector = (sel) => {
    if (sel === '.set-err') return err;
    if (sel === '.tg-w') return word;
    if (sel === 'input[type="radio"]:checked') return checked === null ? null : { value: checked };
    if (sel === '[role="switch"]') return kind === 'switch' ? control : null;
    if (sel === '.set-hex') return node({ doc });
    return sel.startsWith('input:not') || sel.includes('[role="switch"]') ? control : null;
  };
  b.querySelectorAll = (sel) => (sel === 'input[type="checkbox"]:checked' ? picks.map((v) => ({ value: v })) : []);
  b.closest = (sel) => (sel === '.set-panel' ? panel : null);
  control.closest = (sel) => (sel === '.set-ctl' ? b : sel === '.set-ctl [role="switch"]' && kind === 'switch' ? control : null);
  return b;
}

const SETTINGS = () => ({
  engineReels: { enabled: true, shotPromotion: false },
  production: { coldOpen: 'auto', voice: { provider: 'kokoro', kokoroSpeed: 1.1 }, tighten: { enabled: false, maxPause: 0.6 } },
  publishing: { platforms: ['instagram', 'youtube'] },
});
const MEMORY = () => ({ doList: [], avoidList: [], vocabulary: [], notes: 'old notes' });

/** Mounts the screen on stand-ins. `answer(method, path, body, calls)` may return/throw/await to script the server. */
async function rig({ hostname = 'localhost', answer = async () => ({}), route = { rest: [], params: {} }, panel = null, getFails = null } = {}) {
  const body = node();
  const doc = { activeElement: body, added: 0, removed: 0, addEventListener() { doc.added += 1; }, removeEventListener() { doc.removed += 1; } };
  body.doc = doc;
  const boxes = [
    box(doc, 'production.voice.kokoroSpeed', 'number', { value: '1.1', panel }),
    box(doc, 'engineReels.enabled', 'switch', { on: true }),
    box(doc, 'production.voice.provider', 'select', { value: 'kokoro' }),
    box(doc, 'memory.notes', 'textarea', { value: 'old notes' }),
    box(doc, 'production.tighten.maxPause', 'number', { value: '0.6' }),
  ];
  const by = Object.fromEntries(boxes.map((b) => [b.dataset.path, b]));
  const bar = node({ doc });
  let barHtml = '';
  Object.defineProperty(bar, 'innerHTML', { get: () => barHtml, set: (v) => { barHtml = v; doc.activeElement = body; } }); // a repaint deletes what had focus
  const slots = { '#set-bar': bar, '#set-say': node({ doc }), '#set-alert': node({ doc }) };
  const status = node({ doc });
  const retry = node({ doc });
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  const view = node({
    doc, innerHTML: '', ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    querySelector(sel) {
      if (sel === '#set-status') return /id="set-status"/.test(barHtml) ? status : null;
      if (sel === '[data-act="retry"]') return /data-act="retry"/.test(view.innerHTML) ? retry : null;
      return slots[sel] ?? null;
    },
    querySelectorAll: (sel) => (sel === '.set-ctl, .set-ro' ? boxes : sel === '.set-panel' && panel ? [panel] : []),
    contains: (n) => n !== null && n !== body,
  });
  const calls = [];
  const api = async (method, path, payload) => {
    calls.push([method, path, payload]);
    if (method === 'GET' && path === '/api/settings') {
      if (getFails) throw getFails;
      return { settings: SETTINGS(), brandMemory: MEMORY(), problems: [] };
    }
    return answer(method, path, payload, calls);
  };
  const events = [];
  const winHandlers = new Map();
  const win = {
    location: { hostname, hash: '#/settings' }, confirmAsked: [], confirmAnswer: false,
    CustomEvent, dispatchEvent: (e) => { events.push(e.type); },
    confirm(text) { win.confirmAsked.push(text); return win.confirmAnswer; },
    addEventListener(type, fn) { winHandlers.set(type, fn); }, removeEventListener(type) { winHandlers.delete(type); },
  };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  await flush();
  const fire = (type, target, extra = {}) => { for (const fn of handlers.get(type) ?? []) fn({ target, preventDefault() {}, ...extra }); };
  const act = (name) => node({ doc, closest: (sel) => (sel === '[data-act]' ? { dataset: { act: name } } : null) });
  return {
    view, by, bar, slots, status, retry, doc, body, win, winHandlers, events, calls, leave, stop, counts, handlers, fire, act,
    type: (path, text) => { by[path].control.value = text; fire('input', by[path].control); },
    flip: (path) => fire('click', by[path].control),
    save: async () => { fire('click', act('save')); await flush(); },
    puts: () => calls.filter(([m]) => m === 'PUT'),
    barText: () => barHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
  };
}

const refusal = (code, status, message, extra = {}) => Object.assign(new Error(message), { code, status, ...extra });

// ---------- the small DOM helpers ----------
test('rawOf reads each kind: text, number and select from the box, a pick from the checked radio, a switch from aria-checked, many from the ticked boxes', () => {
  const doc = { activeElement: null };
  assert.equal(rawOf(box(doc, 'a', 'number', { value: '1.5' }), { kind: 'number' }), '1.5');
  assert.equal(rawOf(box(doc, 'a', 'select', { value: 'sapi' }), { kind: 'select' }), 'sapi');
  assert.equal(rawOf(box(doc, 'a', 'textarea', { value: 'a\nb' }), { kind: 'textarea' }), 'a\nb');
  assert.equal(rawOf(box(doc, 'a', 'seg', { checked: 'off' }), { kind: 'seg' }), 'off');
  assert.equal(rawOf(box(doc, 'a', 'seg', {}), { kind: 'seg' }), '', 'nothing picked');
  assert.equal(rawOf(box(doc, 'a', 'switch', { on: true }), { kind: 'switch' }), true);
  assert.equal(rawOf(box(doc, 'a', 'switch', { on: false }), { kind: 'switch' }), false);
  assert.deepEqual(rawOf(box(doc, 'a', 'multi', { picks: ['youtube', 'instagram'] }), { kind: 'multi' }), ['youtube', 'instagram']);
});

test('flipSwitch flips the state, the look and the word; showError ties an error to the box and clears it again', () => {
  const doc = { activeElement: null };
  const sw = box(doc, 'engineReels.enabled', 'switch', { on: false });
  assert.equal(flipSwitch(sw.control), true);
  assert.equal(sw.control.getAttribute('aria-checked'), 'true');
  assert.equal(sw.word.textContent, W.on);
  assert.equal(flipSwitch(sw.control), false);
  assert.equal(sw.word.textContent, W.off);
  const n = box(doc, 'production.voice.kokoroSpeed', 'number', { value: 'x' });
  showError(n, defOf('production.voice.kokoroSpeed'), 'range');
  assert.equal(n.err.hidden, false);
  assert.match(n.err.textContent, /from 0\.7 to 1\.4/);
  assert.equal(n.control.getAttribute('aria-invalid'), 'true');
  showError(n, defOf('production.voice.kokoroSpeed'), null);
  assert.equal(n.err.hidden, true);
  assert.equal(n.control.getAttribute('aria-invalid'), null);
});

test('reveal: shows the group of a hidden field, opens its folds, focuses the control; an unknown field is not found', () => {
  const doc = { activeElement: null };
  const panel = node({ hidden: true, id: 'set-p-voice' });
  const b = box(doc, 'production.voice.kokoroSpeed', 'number', { panel });
  const shown = [];
  const root = { querySelectorAll: () => [b] };
  assert.equal(reveal(root, 'production.voice.kokoroSpeed', (id) => shown.push(id)), true);
  assert.deepEqual(shown, ['voice']);
  assert.equal(b.control.focusCount, 1);
  assert.equal(reveal(root, 'nope', () => {}), false);
  b.hidden = true;
  b.control.focusCount = 0;
  assert.equal(reveal(root, 'production.voice.kokoroSpeed', () => {}), false, 'a field that waits on another choice cannot take focus');
  assert.equal(b.control.focusCount, 0, 'a hidden field is not focused (nobody could see where focus went)');
});

// ---------- typing, switches, Save ----------
test('typing a wrong number shows its error; Save then says which field to fix and focuses it; a right number clears the error', async () => {
  const r = await rig();
  r.type('production.voice.kokoroSpeed', '9');
  assert.equal(r.by['production.voice.kokoroSpeed'].err.hidden, false);
  assert.match(r.barText(), /1 change not saved/);
  await r.save();
  assert.match(r.barText(), /Fix 1 field first: Kokoro speed\./);
  assert.equal(r.by['production.voice.kokoroSpeed'].control.focusCount, 1, 'the bad field gets focus');
  assert.deepEqual(r.puts(), [], 'nothing was sent');
  r.type('production.voice.kokoroSpeed', '1.3');
  assert.equal(r.by['production.voice.kokoroSpeed'].err.hidden, true);
});

test('a switch click flips it and counts as a change; clicking it back is no change', async () => {
  const r = await rig();
  r.flip('engineReels.enabled');
  assert.equal(r.by['engineReels.enabled'].control.getAttribute('aria-checked'), 'false');
  assert.match(r.barText(), /1 change not saved/);
  r.flip('engineReels.enabled');
  assert.equal(r.barText(), '', 'back to the saved value: nothing to save');
});

test('Save sends only the changed field, then says Saved, tells the app, and puts focus on the message', async () => {
  const r = await rig({ answer: async () => ({ ...SETTINGS(), engineReels: { enabled: false, shotPromotion: false } }) });
  r.flip('engineReels.enabled');
  await r.save();
  assert.deepEqual(r.puts(), [['PUT', '/api/settings', { engineReels: { enabled: false } }]]);
  assert.match(r.barText(), /^Saved 1 change\.$/);
  assert.deepEqual(r.events, ['app:settings-changed']);
  assert.equal(r.status.focusCount, 1, 'focus is not left on a button that is gone');
  assert.notEqual(r.doc.activeElement, r.body);
});

test('Discard puts the saved values back and says so', async () => {
  const r = await rig();
  r.flip('engineReels.enabled');
  r.fire('click', r.act('discard'));
  await flush();
  assert.match(r.barText(), /Changes discarded\./);
  assert.deepEqual(r.puts(), []);
});

// ---------- refusals ----------
test('F2 and B-2: a refusal that names a field says which one and the rule, focuses that field, and keeps the typed value', async () => {
  const details = [{ path: 'production.tighten.maxPause', message: 'Too big: expected number to be <=2' }];
  const r = await rig({ answer: async () => { throw refusal('validation_failed', 422, 'Settings are invalid', { details }); } });
  r.type('production.tighten.maxPause', '5'); // the older field has no limits, so the page sends it and the server refuses
  assert.equal(r.by['production.tighten.maxPause'].err.hidden, true, 'no client error: the page does not know the rule');
  const store = r.by['production.tighten.maxPause'];
  await r.save();
  assert.match(r.barText(), /Settings were not saved\. Longest pause kept \(seconds\): use a number of 2 or less\. Your changes are still here\./);
  assert.equal(store.control.focusCount, 1, 'the named field has focus');
  assert.equal(store.control.value, '5', 'what he typed is still there');
  assert.match(r.barText(), /1 change not saved/, 'and still counts as a change');
});

test('F2: a refusal with no field to name puts focus on the message, not on the page body', async () => {
  const r = await rig({ answer: async () => { throw refusal('internal', 500, 'Disk is full'); } });
  r.type('memory.notes', 'new notes');
  r.doc.activeElement = r.act('save'); // the pressed Save button
  r.view.contains = (n) => n !== r.body;
  await r.save();
  assert.match(r.barText(), /Disk is full\./);
  assert.equal(r.status.focusCount, 1);
  assert.notEqual(r.doc.activeElement, r.body);
});

test('B-5: a stale page says it is out of date, with no CSRF word, and keeps what was typed', async () => {
  const r = await rig({ answer: async () => { throw refusal('csrf', 403, 'Missing or invalid CSRF token — reload the page'); } });
  r.type('memory.notes', 'new notes');
  await r.save();
  assert.match(r.barText(), /This page is out of date\. Reload it, then save again\./);
  assert.doesNotMatch(r.barText(), /csrf/i);
  assert.equal(r.by['memory.notes'].control.value, 'new notes');
});

test('the mixed result: settings saved, notes refused -> it says so, the notes stay a change, and Retry sends only the notes', async () => {
  let memoryOpen = false;
  const r = await rig({
    answer: async (method, path) => {
      if (path === '/api/settings') return { ...SETTINGS(), engineReels: { enabled: false, shotPromotion: false } };
      if (!memoryOpen) throw refusal('validation_failed', 422, 'Notes are too long');
      return { ...MEMORY(), notes: 'new notes' };
    },
  });
  r.flip('engineReels.enabled');
  r.type('memory.notes', 'new notes');
  await r.save();
  assert.match(r.barText(), /Your settings were saved, but your brand memory was not\. Notes are too long\./);
  assert.match(r.barText(), /1 change not saved/, 'only the notes are still a change');
  assert.deepEqual(r.events, ['app:settings-changed'], 'the settings did change: the app is told');
  assert.equal(r.status.focusCount, 1);
  memoryOpen = true;
  const before = r.puts().length;
  await r.save();
  const later = r.puts().slice(before);
  assert.deepEqual(later.map(([, path]) => path), ['/api/brand-memory'], 'only the notes are sent again');
  assert.match(r.barText(), /^Saved 1 change\.$/);
});

test('an edit made while a save runs is still a change after the answer; two quick saves and Ctrl+S during a save send one request', async () => {
  let release;
  const r = await rig({ answer: () => new Promise((resolve) => { release = () => resolve({ ...SETTINGS(), engineReels: { enabled: false, shotPromotion: false } }); }) });
  r.flip('engineReels.enabled');
  r.fire('click', r.act('save'));
  r.fire('click', r.act('save'));
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  await flush();
  assert.equal(r.puts().length, 1, 'one request');
  r.type('memory.notes', 'typed while saving');
  r.fire('click', r.act('discard'));
  await flush();
  assert.match(r.slots['#set-say'].textContent, /Saving/, 'Discard waits for the save instead of redrawing old values');
  release();
  await flush();
  assert.match(r.barText(), /1 change not saved/, 'the newer edit survives the answer');
  assert.equal(r.by['memory.notes'].control.value, 'typed while saving');
});

// ---------- device authority ----------
test('F8: a phone address is read-only from the start: no controls, one line, and Save or Ctrl+S sends nothing', async () => {
  const r = await rig({ hostname: '192.168.1.20' });
  assert.match(r.view.innerHTML, /Change this at the laptop/);
  assert.doesNotMatch(r.view.innerHTML, /<input|<select|<textarea|role="switch"|data-act="save"/);
  r.type('memory.notes', 'x');
  r.fire('click', r.act('save'));
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  await flush();
  assert.deepEqual(r.puts(), []);
  assert.equal(r.barText(), '');
});

test('F8: a laptop page that is told "laptop only" turns read-only, keeps the typed value on screen, and never sends again', async () => {
  const r = await rig({ answer: async () => { throw refusal('laptop_only', 403, 'Do this on the laptop.'); } });
  r.type('memory.notes', 'typed on a stale page');
  await r.save();
  assert.equal(r.puts().length, 1);
  assert.match(r.view.innerHTML, /Change this at the laptop/);
  assert.doesNotMatch(r.view.innerHTML, /<input|<textarea|role="switch"/);
  assert.match(r.view.innerHTML, /typed on a stale page/, 'the typed value is still visible, as words');
  assert.doesNotMatch(r.barText(), /Save|Discard/);
  assert.match(r.barText(), /Change this at the laptop\./);
  r.fire('click', r.act('save'));
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  r.type('memory.notes', 'more');
  await flush();
  assert.equal(r.puts().length, 1, 'no second request');
});

test('F8: a load that is told "laptop only" shows the one line and no Try again button', async () => {
  const r = await rig({ getFails: refusal('laptop_only', 403, 'Do this on the laptop.') });
  assert.match(r.view.innerHTML, /Change this at the laptop/);
  assert.doesNotMatch(r.view.innerHTML, /data-act="retry"/);
});

test('F6c: a load that fails says so with Try again; a timeout says its own words; Try again loads again', async () => {
  const r = await rig({ getFails: refusal('internal', 500, 'boom') });
  assert.match(r.view.innerHTML, /Your settings did not load\. Try again\./);
  assert.match(r.view.innerHTML, /data-act="retry"/);
  assert.equal(typeof r.retry.on.click, 'function', 'Try again is wired');
  const slow = await rig({ getFails: refusal('timeout', 0, 'The app took too long to answer.') });
  assert.match(slow.view.innerHTML, /The app took too long to answer\./);
  assert.doesNotMatch(slow.view.innerHTML, /did not load/);
});

// ---------- the other fixes ----------
test('a field that hides with a wrong value in it is dropped, so it can no longer block the save', async () => {
  const r = await rig({ answer: async () => ({ ...SETTINGS(), production: { ...SETTINGS().production, voice: { provider: 'sapi', kokoroSpeed: 1.1 } } }) });
  r.type('production.voice.kokoroSpeed', 'abc');
  assert.equal(r.by['production.voice.kokoroSpeed'].err.hidden, false);
  r.by['production.voice.provider'].control.value = 'sapi';
  r.fire('change', r.by['production.voice.provider'].control);
  assert.equal(r.by['production.voice.kokoroSpeed'].hidden, true, 'the Kokoro field is hidden for another voice');
  assert.equal(r.by['production.voice.kokoroSpeed'].err.hidden, true, 'its error is gone');
  assert.equal(r.by['production.voice.kokoroSpeed'].control.value, '1.1', 'the saved value is back in the box');
  await r.save();
  assert.deepEqual(r.puts().map(([, , body]) => body), [{ production: { voice: { provider: 'sapi' } } }], 'the save goes through with the one real change');
});

test('a deep link opens the field: its group is shown and the control is focused', async () => {
  const panel = node({ hidden: true, id: 'set-p-voice' });
  const r = await rig({ route: { rest: ['voice'], params: { field: 'production.voice.kokoroSpeed' } }, panel });
  assert.equal(r.by['production.voice.kokoroSpeed'].control.focusCount, 1);
  assert.equal(panel.hidden, false, 'the panel of the field is shown');
});

// ---------- leaving ----------
test('F3: with changes the page registers a leave guard that asks once, discards on a yes, and answers at once when there is nothing to lose', async () => {
  const r = await rig();
  assert.equal(typeof r.leave.get(), 'function');
  assert.equal(r.leave.get()({}), true, 'nothing to lose: go on, no question');
  r.flip('engineReels.enabled');
  const answer = r.leave.get()({});
  assert.equal(typeof answer.then, 'function', 'a question');
  assert.equal(await answer, false, 'the default of the box is to stay');
  assert.deepEqual(r.win.confirmAsked, [W.leave]);
  r.win.confirmAnswer = true;
  assert.equal(await r.leave.get()({}), true);
  assert.equal(r.barText(), '', 'the changes are gone');
  assert.equal(r.leave.get()({}), true, 'after a yes the changes are gone, so the next move is not asked about');
});

test('F3: closing or reloading the tab with changes asks the browser (beforeunload); with none it does not', async () => {
  const r = await rig();
  const stop = { prevented: 0, returnValue: undefined, preventDefault() { this.prevented += 1; } };
  r.winHandlers.get('beforeunload')(stop);
  assert.equal(stop.prevented, 0);
  r.flip('engineReels.enabled');
  r.winHandlers.get('beforeunload')(stop);
  assert.equal(stop.prevented, 1);
});

test('F4: leaving removes every listener it added, takes its guard with it, and a late answer draws nothing', async () => {
  let release;
  const r = await rig({ answer: () => new Promise((resolve) => { release = () => resolve({ ...SETTINGS(), engineReels: { enabled: false, shotPromotion: false } }); }) });
  assert.ok(r.counts.added >= 4, 'input, change, keydown and click are listened to');
  r.flip('engineReels.enabled');
  r.fire('click', r.act('save'));
  await flush();
  const html = r.view.innerHTML;
  const barBefore = r.bar.innerHTML;
  r.stop();
  assert.equal(r.counts.removed, r.counts.added, 'every view listener is removed');
  assert.equal(r.doc.removed, r.doc.added, 'every document listener is removed');
  assert.equal(r.winHandlers.size, 0, 'every window listener is removed');
  assert.equal(r.leave.get(), null, 'the guard is gone');
  release();
  await flush();
  assert.equal(r.view.innerHTML, html, 'the page was not redrawn');
  assert.equal(r.bar.innerHTML, barBefore, 'the bar was not redrawn');
  assert.equal(r.status.focusCount, 0, 'nothing took focus');
  assert.deepEqual(r.events, ['app:settings-changed'], 'the app still hears that settings changed');
});

test('F4: leaving before the settings arrive draws nothing when they do', async () => {
  let release;
  const view = node({ innerHTML: '', ownerDocument: { activeElement: null }, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [] });
  const stop = mount(view, { rest: [], params: {} }, {
    win: { location: { hostname: 'localhost', hash: '' }, addEventListener() {}, removeEventListener() {} },
    api: () => new Promise((resolve) => { release = () => resolve({ settings: SETTINGS(), brandMemory: MEMORY(), problems: [] }); }),
    leave: createLeaveRegistry().set,
  });
  await flush();
  const loading = view.innerHTML;
  assert.match(loading, /Loading your settings/);
  stop();
  release();
  await flush();
  assert.equal(view.innerHTML, loading, 'nothing was drawn after leaving');
});

test('P4: a refusal that names a field hidden by another choice puts focus on the message, not on the page body', async () => {
  const details = [{ path: 'production.voice.kokoroSpeed', message: 'Too big: expected number to be <=1.4' }];
  const r = await rig({ answer: async () => { throw refusal('validation_failed', 422, 'Settings are invalid', { details }); } });
  r.type('production.voice.kokoroSpeed', '1.2'); // a valid change to a Kokoro-only field ...
  r.by['production.voice.provider'].control.value = 'sapi';
  r.fire('change', r.by['production.voice.provider'].control); // ... and then another voice is picked: the field hides, its change stays
  assert.equal(r.by['production.voice.kokoroSpeed'].hidden, true);
  r.doc.activeElement = r.act('save'); // the pressed Save button, gone when the bar is drawn again
  await r.save();
  assert.match(r.barText(), /Kokoro speed: use a number of 1\.4 or less\./);
  assert.equal(r.by['production.voice.kokoroSpeed'].control.focusCount, 0, 'nobody can see a hidden box');
  assert.equal(r.status.focusCount, 1, 'the message has focus');
  assert.notEqual(r.doc.activeElement, r.body);
});

test('reveal: a setting shown as words only (nothing to focus) is scrolled into view', () => {
  const doc = { activeElement: null };
  let scrolled = 0;
  const words = node({ doc, dataset: { path: 'ai.local.baseUrl' }, scrollIntoView: () => { scrolled += 1; } });
  words.closest = () => null;
  assert.equal(reveal({ querySelectorAll: () => [words] }, 'ai.local.baseUrl', () => {}), true);
  assert.equal(scrolled, 1);
});

// ---------- double presses (the controls that write at once) ----------
/** A click as the browser gives it out: listeners in order, until one stops the rest. Returns true when the press was stopped. */
function tap(r, dataset) {
  let stopped = false;
  const el = { dataset, disabled: false };
  const ev = { target: { closest: (sel) => (sel === 'button' ? el : null) }, preventDefault() {}, stopImmediatePropagation() { stopped = true; } };
  for (const fn of r.handlers.get('click') ?? []) {
    fn(ev);
    if (stopped) break;
  }
  return stopped;
}

test('a double press on a control that writes at once is stopped before anything acts on it', async () => {
  const direct = [{ saf: 'pause' }, { ai: 'flip' }, ...['connect', 'reset-trial', 'fb-toggle', 'fb-check', 'serve-on', 'serve-off', 'pair', 'tg-pair', 'tg-test'].map((acc) => ({ acc }))];
  const r = await rig();
  for (const dataset of direct) {
    assert.equal(tap(r, dataset), false, `first press: ${JSON.stringify(dataset)}`);
    assert.equal(tap(r, dataset), true, `second tap: ${JSON.stringify(dataset)}`);
  }
  r.stop();
});

test('a held-down Ctrl+S sends nothing; one press saves', async () => {
  const r = await rig();
  r.flip('engineReels.enabled');
  r.fire('keydown', r.body, { key: 's', ctrlKey: true, repeat: true });
  await flush();
  assert.deepEqual(r.puts(), []);
  r.fire('keydown', r.body, { key: 's', ctrlKey: true, repeat: false });
  await flush();
  assert.equal(r.puts().length, 1);
  r.stop();
});

test('a search result opens the real field, marks it and says where it is; it writes nothing and leaves unsaved words alone', async () => {
  const r = await rig();
  const marks = [];
  r.by['memory.notes'].classList = { add: (name) => marks.push(name), remove() {} };
  r.type('production.voice.kokoroSpeed', '1.2');
  const hit = (id) => ({ closest: (sel) => (sel === '[data-find]' ? { dataset: { find: id } } : null) });
  r.fire('click', hit('memory.notes'));
  assert.equal(r.doc.activeElement, r.by['memory.notes'].control);
  assert.deepEqual(marks, ['set-found']);
  assert.match(r.slots['#set-say'].textContent, /Look and captions/);
  r.fire('click', hit('not-a-setting'));
  assert.equal(r.doc.activeElement, r.by['memory.notes'].control, 'an unknown name does nothing');
  assert.equal(r.puts().length, 0);
  assert.match(r.barText(), /1 change not saved/);
  r.stop();
});

test('the menu and a search result in another group ask before a typed token, key or voice words are lost; "no" keeps them and stays', async () => {
  const hit = (id) => ({ closest: (sel) => (sel === '[data-find]' ? { dataset: { find: id } } : null) });
  const cases = [['accounts', '[data-slot="accounts"]', { accInput: 'token' }], ['accounts', '[data-slot="keys"]', { accInput: 'key' }], ['personal', '[data-slot="personal"]', { perInput: 'words' }]];
  for (const [group, slot, dataset] of cases) {
    const r = await rig({ route: { rest: [group], params: {} }, panel: node({ hidden: true, id: 'set-p-voice' }) });
    const typed = node({ doc: r.doc, dataset, value: 'typed by him' });
    const inputs = Object.keys(dataset)[0] === 'perInput' ? '[data-per-input]' : '[data-acc-input]';
    r.slots[slot] = node({ doc: r.doc, innerHTML: '', contains: () => false, querySelectorAll: (sel) => (sel === inputs ? [typed] : []) });
    r.by['production.voice.kokoroSpeed'].classList = { add() {}, remove() {} };
    const asked = r.win.confirmAsked.length;
    r.fire('click', { closest: (sel) => (sel === '[data-go]' ? { dataset: { go: 'brand' } } : null) });
    assert.deepEqual([r.win.confirmAsked.slice(asked), typed.value, r.slots['#set-say'].textContent], [[W.dropTyped], 'typed by him', ''], `${slot}: the menu`);
    r.fire('click', hit('production.voice.kokoroSpeed'));
    assert.deepEqual(r.win.confirmAsked.slice(asked + 1), [W.dropTyped], slot);
    assert.equal(typed.value, 'typed by him', slot);
    assert.equal(r.by['production.voice.kokoroSpeed'].control.focusCount, 0, 'he stays where he is');
    r.win.confirmAnswer = true;
    r.fire('click', hit('production.voice.kokoroSpeed'));
    assert.equal(typed.value, '', 'he agreed: the old rule empties it');
    assert.equal(r.by['production.voice.kokoroSpeed'].control.focusCount, 1);
    r.fire('click', hit('production.voice.kokoroSpeed'));
    assert.equal(r.win.confirmAsked.length, asked + 3, 'nothing typed, no question');
    r.stop();
  }
});
