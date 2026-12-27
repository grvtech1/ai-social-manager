// App v5 (UI3 Settings slice B3): the browser side of the System group, run against small stand-in elements and a stand-in server (no browser, no
// network, nothing real). What this proves: the System fields are typed, parsed against the older limits, counted as changes, saved as ONLY the changed
// fields in the older nested patch, a typed-back value is no change, a refusal keeps what was typed and says which field and why in the older words,
// the phone sees words and sends nothing, the page opens on a deep link, nothing but one read happens on load, and Series (Riso) is only ever changed
// by its own switch. What it cannot prove: real focus, real layout, the real confirm box (a browser run does).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';

globalThis.document ??= { querySelector: () => null }; // the shared API client reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { SYSTEM_DEFS } = await import('../public/v5/features/settings/system.model.js');
const { settings: W } = await import('../public/v5/strings/en.settings.js');
const { STRINGS: V2 } = await import('../public/v2/strings/en.js');

const F = V2.settingsA.system.fields;
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 8; i += 1) await tick(); };
const refusal = (code, status, message, extra = {}) => Object.assign(new Error(message), { code, status, ...extra });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const merge = (base, patch) => Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(patch)])].map((k) => [k, isObj(base[k]) && isObj(patch[k]) ? merge(base[k], patch[k]) : k in patch ? patch[k] : base[k]]));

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

function box(doc, path, kind, { value = '', on = false, panel = null } = {}) {
  const word = node({ doc });
  const control = node({ doc, value });
  if (kind === 'switch') { control.setAttribute('aria-checked', on ? 'true' : 'false'); control.querySelector = (sel) => (sel === '.tg-w' ? word : null); }
  const err = node({ doc, hidden: true });
  const b = node({ doc, dataset: { path, kind } });
  b.control = control; b.err = err; b.word = word;
  b.querySelector = (sel) => {
    if (sel === '.set-err') return err;
    if (sel === '.tg-w') return word;
    if (sel === '[role="switch"]') return kind === 'switch' ? control : null;
    return sel.startsWith('input:not') || sel.includes('[role="switch"]') ? control : null;
  };
  b.closest = (sel) => (sel === '.set-panel' ? panel : null);
  control.closest = (sel) => (sel === '.set-ctl' ? b : sel === '.set-ctl [role="switch"]' && kind === 'switch' ? control : null);
  return b;
}

const SETTINGS = () => ({
  backup: { keep: 10, dailyTime: '02:30', copyToDir: '', pruneRendersAfterDays: 30 },
  cloud: { enabled: false, accelerator: 'NvidiaTeslaT4', batchDelayMinutes: 5, maxWaitMinutes: 120, voiceEnhance: false, fallbackToLaptop: true, keepOnKaggle: false },
  aiClips: { engine: 'ltx', portraitSize: '720x1280', landscapeSize: '1280x720', maxPerRun: 4, maxMinutes: 180 },
  contentMix: { tutorial: 50, news: 30, experiment: 20 },
  research: { scope: 'ai_tech', dailyTime: '07:00', maxItemsPerSource: 10, newsMaxAgeDays: 7, trendingMinHnPoints: 100, excludeTopics: ['crypto'], competitors: [] },
  analytics: { snapshotAgesHours: [1, 6, 24], weeklyReportDay: 'Mon', weeklyReportTime: '18:30', minPostsForComparison: 5 },
  risoReels: { enabled: false },
});
const SYSTEM_PANEL = /<section class="set-panel"[^>]*id="set-p-system"[\s\S]*?<\/section>\s*(?=<section class="set-panel"|<\/div>)/;
const at = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const textOf = (def, v) => (def.kind === 'lines' ? (Array.isArray(v) ? v.join('\n') : '') : v === undefined || v === null ? '' : String(v));

/** Mounts the screen on stand-ins. The stand-in server keeps the settings, merges a PUT into them, and answers like the app. `refuse` scripts a refusal. */
async function rig({ hostname = 'localhost', refuse = null, route = { rest: ['system'], params: {} }, panel = null, hold = null, riso = false } = {}) {
  const body = node();
  const doc = { activeElement: body, added: 0, removed: 0, addEventListener() { doc.added += 1; }, removeEventListener() { doc.removed += 1; } };
  body.doc = doc;
  let server = SETTINGS();
  server.risoReels.enabled = riso; // the saved value of the Series (Riso) switch: false, true, or an odd value a damaged file could hold
  const boxes = SYSTEM_DEFS.map((d) => box(doc, d.path, d.kind, { value: textOf(d, at(server, d.path)), on: at(server, d.path) === true, panel }));
  const by = Object.fromEntries(boxes.map((b) => [b.dataset.path, b]));
  const bar = node({ doc });
  let barHtml = '';
  Object.defineProperty(bar, 'innerHTML', { get: () => barHtml, set: (v) => { barHtml = v; doc.activeElement = body; } }); // a repaint deletes what had focus
  const slots = { '#set-bar': bar, '#set-say': node({ doc }), '#set-alert': node({ doc }) };
  const status = node({ doc });
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  const view = node({
    doc, innerHTML: '', ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    querySelector(sel) {
      if (sel === '#set-status') return /id="set-status"/.test(barHtml) ? status : null;
      return slots[sel] ?? null;
    },
    querySelectorAll: (sel) => (sel === '.set-ctl, .set-ro' ? boxes : sel === '.set-panel' && panel ? [panel] : []),
    contains: (n) => n !== null && n !== body,
  });
  const calls = [];
  const api = async (method, path, payload) => {
    calls.push([method, path, structuredClone(payload)]);
    if (method === 'GET' && path === '/api/settings') return { settings: structuredClone(server), brandMemory: {}, problems: [] };
    if (hold) await hold.promise;
    if (refuse) throw refuse(method, path, payload);
    if (method === 'PUT' && path === '/api/settings') { server = merge(server, payload); return structuredClone(server); }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const events = [];
  const winHandlers = new Map();
  const win = {
    location: { hostname, hash: '#/settings/system' }, confirmAsked: [], confirmAnswer: false,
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
    view, by, bar, status, doc, body, win, winHandlers, events, calls, leave, stop, counts, fire, act, slots, server: () => server,
    type: (path, text) => { by[path].control.value = text; fire('input', by[path].control); },
    flip: (path) => fire('click', by[path].control),
    save: async () => { fire('click', act('save')); await flush(); },
    puts: () => calls.filter(([m]) => m === 'PUT'),
    barText: () => barHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
  };
}

// ---------- load ----------
test('opening the System group reads the settings and which keys are saved (to say when the Kaggle token is missing), and nothing else: no write, no engine, no backup, no Kaggle call', async () => {
  const r = await rig();
  assert.deepEqual(r.calls, [['GET', '/api/settings', undefined], ['GET', '/api/secrets', undefined]]);
  assert.match(r.view.innerHTML, /<h2 id="set-g-system" tabindex="-1">Cloud and research<\/h2>/);
  assert.match(r.view.innerHTML, /data-go="system"[^>]*aria-current="true"/);
  assert.doesNotMatch(r.view.innerHTML, /<section class="set-panel"[^>]*id="set-p-system"[^>]*hidden/);
  assert.equal(r.barText(), '');
  assert.equal(r.slots['#set-say'].textContent, '', 'nothing was announced for a page that was only opened');
});

// ---------- typing and the older limits ----------
test('a wrong number shows the older limits next to its field; Save then names the field in its own words (never a dotted name), focuses it and sends nothing', async () => {
  const r = await rig();
  r.type('backup.keep', '99');
  assert.equal(r.by['backup.keep'].err.hidden, false);
  assert.match(r.by['backup.keep'].err.textContent, /from 1 to 60/);
  assert.match(r.barText(), /1 change not saved/);
  await r.save();
  assert.match(r.barText(), new RegExp(`Fix 1 field first: ${F.keep.label.replace(/[()]/g, '\\$&')}\\.`));
  assert.doesNotMatch(r.barText(), /backup\.keep/);
  assert.equal(r.by['backup.keep'].control.focusCount, 1);
  assert.deepEqual(r.puts(), []);
  r.type('backup.keep', '12');
  assert.equal(r.by['backup.keep'].err.hidden, true);
});

test('a wrong time and a wrong list of numbers are explained in the older words and block Save, each named by its label', async () => {
  const r = await rig();
  r.type('backup.dailyTime', '2:30');
  assert.match(r.by['backup.dailyTime'].err.textContent, /time such as/);
  r.type('analytics.snapshotAgesHours', '1\nsoon');
  assert.equal(r.by['analytics.snapshotAgesHours'].err.textContent, 'Use numbers only, one on each line.');
  assert.equal(r.by['analytics.snapshotAgesHours'].control.getAttribute('aria-invalid'), 'true');
  await r.save();
  assert.match(r.barText(), /Fix 2 fields first: Daily backup time, When to measure a post \(hours after posting, one per line\)\./);
  assert.deepEqual(r.puts(), []);
  r.type('analytics.snapshotAgesHours', '2\n12');
  assert.equal(r.by['analytics.snapshotAgesHours'].err.hidden, true);
  assert.equal(r.by['analytics.snapshotAgesHours'].control.getAttribute('aria-invalid'), null);
});

// ---------- Save: partial patch, no-op ----------
test('Save sends only the changed fields as the older nested patch, says Saved 3 changes, tells the app, and the saved values become the truth', async () => {
  const r = await rig();
  r.type('backup.keep', '12');
  r.flip('cloud.enabled');
  r.type('analytics.snapshotAgesHours', '2\n12');
  assert.match(r.barText(), /3 changes not saved/);
  await r.save();
  assert.deepEqual(r.puts(), [['PUT', '/api/settings', { backup: { keep: 12 }, cloud: { enabled: true }, analytics: { snapshotAgesHours: [2, 12] } }]]);
  assert.match(r.barText(), /^Saved 3 changes\.$/);
  assert.deepEqual(r.events, ['app:settings-changed']);
  assert.equal(r.status.focusCount, 1, 'focus is not left on a button that is gone');
  assert.deepEqual(r.server().analytics.snapshotAgesHours, [2, 12]);
  r.type('backup.keep', '10'); // after the save 12 is the saved value: 10 is a change again
  assert.match(r.barText(), /1 change not saved/);
});

test('typing the saved value back is no change and Save sends nothing; a list typed with other spacing is the same list', async () => {
  const r = await rig();
  r.type('backup.keep', '11');
  assert.match(r.barText(), /1 change not saved/);
  r.type('backup.keep', '10');
  assert.equal(r.barText(), '', 'back to the saved value: nothing to save');
  r.type('analytics.snapshotAgesHours', ' 1 \r\n\r\n6\n24 ');
  r.type('research.excludeTopics', '\ncrypto\n');
  r.type('backup.copyToDir', '   ');
  assert.equal(r.barText(), '', 'the same lists with other spacing, and an empty folder left empty, are no change');
  await r.save();
  assert.deepEqual(r.puts(), [], 'a no-op save sends nothing');
  assert.match(r.slots['#set-say'].textContent, /Nothing to save/);
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  await flush();
  assert.deepEqual(r.puts(), []);
});

test('a change to one field never carries another: the patch is the changed paths only, whatever was loaded', async () => {
  const r = await rig();
  r.flip('cloud.fallbackToLaptop');
  await r.save();
  assert.deepEqual(r.puts().map(([, , b]) => b), [{ cloud: { fallbackToLaptop: false } }]);
});

test('one request at a time: two quick Saves and Ctrl+S during a save send one request; an edit made while it runs is still a change after the answer', async () => {
  let release;
  const hold = { promise: new Promise((resolve) => { release = resolve; }) };
  const r = await rig({ hold });
  r.type('backup.keep', '12');
  r.fire('click', r.act('save'));
  r.fire('click', r.act('save'));
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  await flush();
  assert.equal(r.puts().length, 1);
  r.type('backup.pruneRendersAfterDays', '45');
  release();
  await flush();
  assert.match(r.barText(), /1 change not saved/, 'the newer edit survives the answer');
  assert.equal(r.by['backup.pruneRendersAfterDays'].control.value, '45');
});

// ---------- Series (Riso) ----------
test('Series (Riso) reads On only when the saved value is exactly true: a saved "true", 1, "on" or an object reads Off, on a laptop and on a phone', async () => {
  const RISO = /id="set-risoReels-enabled"[^>]*aria-checked="(true|false)"/;
  const RISO_WORDS = /data-path="risoReels\.enabled"[^>]*><span class="set-ro-l">[^<]*<\/span><span class="set-ro-v">([^<]*)<\/span>/;
  for (const odd of ['true', 1, 'on', 'yes', {}, [], null]) {
    const laptop = await rig({ riso: odd });
    assert.equal(RISO.exec(laptop.view.innerHTML)?.[1], 'false', `a saved ${JSON.stringify(odd)} is Off`);
    const phone = await rig({ riso: odd, hostname: 'phone.example.test' });
    assert.equal(RISO_WORDS.exec(phone.view.innerHTML)?.[1], 'Off', `a saved ${JSON.stringify(odd)} is Off in words on a phone`);
  }
  const on = await rig({ riso: true });
  assert.equal(RISO.exec(on.view.innerHTML)?.[1], 'true', 'exactly true is On');
  assert.equal(RISO_WORDS.exec((await rig({ riso: true, hostname: 'phone.example.test' })).view.innerHTML)?.[1], 'On');
  const off = await rig({ riso: false });
  assert.equal(RISO.exec(off.view.innerHTML)?.[1], 'false');
});

test('Series (Riso): off at load, never in a patch it did not cause, and its own switch sends exactly its own patch; nothing else appears when it is on', async () => {
  const r = await rig();
  assert.equal(r.by['risoReels.enabled'].control.getAttribute('aria-checked'), 'false');
  r.type('backup.keep', '12');
  await r.save();
  assert.deepEqual(r.puts().map(([, , b]) => b), [{ backup: { keep: 12 } }], 'another save never carries the Series switch');
  r.flip('risoReels.enabled');
  await r.save();
  assert.deepEqual(r.puts().map(([, , b]) => b).at(-1), { risoReels: { enabled: true } });
  assert.doesNotMatch(r.view.innerHTML, /Update engine|Activate|riso-engine|data-action=|data-act="(?!save|discard|retry)/);
  assert.deepEqual(r.calls.filter(([, path]) => !['/api/settings', '/api/secrets'].includes(path)), [], 'no engine, backup or Kaggle request is ever made from here');
});

// ---------- refusals ----------
test('a refusal that names a field says which one in its older words and the rule, focuses that field, and keeps the typed value as a change', async () => {
  const details = [{ path: 'backup.keep', message: 'Too big: expected number to be <=60' }];
  const r = await rig({ refuse: () => refusal('validation_failed', 422, 'Settings are invalid', { details }) });
  r.type('backup.keep', '12');
  await r.save();
  assert.match(r.barText(), new RegExp(`Settings were not saved\\. ${F.keep.label.replace(/[()]/g, '\\$&')}: use a number of 60 or less\\. Your changes are still here\\.`));
  assert.equal(r.by['backup.keep'].control.focusCount, 1, 'the named field has focus');
  assert.equal(r.by['backup.keep'].control.value, '12', 'what he typed is still there');
  assert.match(r.barText(), /1 change not saved/);
  assert.doesNotMatch(r.barText(), /Settings are invalid|Too big|expected number/);
});

test('the folder refusal (a network share) names the folder field and the rule in plain words; the server\'s checker words never reach the screen', async () => {
  const details = [{ path: 'backup.copyToDir', message: 'The backup folder must be a full path on a drive letter (e.g. G:\\My Drive), not a network share' }];
  const r = await rig({ refuse: () => refusal('validation_failed', 422, 'Settings are invalid', { details }) });
  r.type('backup.copyToDir', '\\\\server\\share');
  await r.save();
  assert.match(r.barText(), /Backup folder away from this PC: The backup folder must be a full path on a drive letter/);
  assert.equal(r.by['backup.copyToDir'].control.focusCount, 1);
  assert.equal(r.by['backup.copyToDir'].control.value, '\\\\server\\share', 'the typed value stays so it can be fixed');
});

test('the content mix that does not add up to 100 is refused in the server\'s own plain sentence; all three typed values stay and still count', async () => {
  const r = await rig({ refuse: () => refusal('validation_failed', 422, 'Content mix must add up to 100 (currently 90)') });
  r.type('contentMix.tutorial', '40');
  await r.save();
  assert.match(r.barText(), /Settings were not saved\. Content mix must add up to 100 \(currently 90\)\. Your changes are still here\./);
  assert.match(r.barText(), /1 change not saved/);
  assert.equal(r.by['contentMix.tutorial'].control.value, '40');
  assert.equal(r.status.focusCount, 1, 'no field to name: the message has focus');
});

test('a stale page says it is out of date with no CSRF word; the typed values stay', async () => {
  const r = await rig({ refuse: () => refusal('csrf', 403, 'Missing or invalid CSRF token - reload the page') });
  r.type('backup.keep', '12');
  await r.save();
  assert.match(r.barText(), new RegExp(W.refusal.stale.replace(/\./g, '\\.')));
  assert.doesNotMatch(r.barText(), /csrf/i);
  assert.equal(r.by['backup.keep'].control.value, '12');
});

test('a failure never claims that nothing changed: the sentence says the changes are still here, which is true of the page, not a claim about the server', async () => {
  const r = await rig({ refuse: () => refusal('internal', 500, 'Disk is full') });
  r.type('backup.keep', '12');
  await r.save();
  assert.match(r.barText(), /Disk is full\./);
  assert.doesNotMatch(r.barText(), /nothing (?:was )?changed|not changed/i);
});

// ---------- device authority ----------
test('a phone address is read-only from the start: 30 words rows, no control, one line, and Save, Ctrl+S and typing send nothing', async () => {
  const r = await rig({ hostname: '192.168.1.20' });
  assert.match(r.view.innerHTML, /Change this at the laptop/);
  const panel = r.view.innerHTML.match(SYSTEM_PANEL)[0];
  assert.equal([...panel.matchAll(/class="set-ro"/g)].length, 30);
  assert.doesNotMatch(panel, /<input|<select|<textarea|role="switch"|<button(?! type="button" class="tlink" data-jump)/); // the jumps to a part of the sheet change nothing
  assert.doesNotMatch(r.view.innerHTML, /data-act="save"/);
  r.type('backup.keep', '12');
  r.flip('risoReels.enabled');
  r.fire('click', r.act('save'));
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  await flush();
  assert.deepEqual(r.puts(), []);
  assert.deepEqual(r.calls.map(([m]) => m), ['GET']);
  assert.equal(r.barText(), '');
});

test('a laptop page that is told "laptop only" turns read-only, shows the typed folder as words, and never sends again (the refusal is visible, not silent)', async () => {
  const r = await rig({ refuse: () => refusal('laptop_only', 403, 'Do this on the laptop.') });
  r.type('backup.copyToDir', 'G:\\Typed Folder');
  await r.save();
  assert.equal(r.puts().length, 1);
  assert.match(r.view.innerHTML, /Change this at the laptop/);
  const panel = r.view.innerHTML.match(SYSTEM_PANEL)[0];
  assert.doesNotMatch(panel, /<input|<textarea|<select|role="switch"/);
  assert.match(panel, /G:\\Typed Folder/, 'the typed value is still visible, as words');
  assert.doesNotMatch(r.barText(), /Save|Discard/);
  assert.match(r.barText(), /Change this at the laptop\./);
  r.fire('click', r.act('save'));
  r.fire('keydown', r.body, { key: 's', ctrlKey: true });
  r.type('backup.keep', '12');
  await flush();
  assert.equal(r.puts().length, 1, 'no second request');
});

test('a refusal that says "local only" gets the plain laptop-itself sentence, never the server\'s words (they name a file)', async () => {
  const r = await rig({ refuse: () => refusal('local_only', 403, 'workDir can only be set on this PC, in data\\local-tools.json') });
  r.type('backup.keep', '12');
  await r.save();
  assert.match(r.barText(), new RegExp(W.refusal.local.replace(/\./g, '\\.')));
  assert.doesNotMatch(r.barText(), /local-tools|workDir|json/i);
});

// ---------- deep link, groups, leaving ----------
test('a deep link opens the field: its group is shown and the control is focused; a field of another group opens its own group', async () => {
  const panel = node({ hidden: true, id: 'set-p-system' });
  const r = await rig({ route: { rest: ['system'], params: { field: 'backup.copyToDir' } }, panel });
  assert.equal(r.by['backup.copyToDir'].control.focusCount, 1);
  assert.equal(panel.hidden, false, 'the panel of the field is shown');
  const other = await rig({ route: { rest: ['rules'], params: { field: 'analytics.weeklyReportDay' } } });
  assert.match(other.view.innerHTML, /data-go="system"[^>]*aria-current="true"/, 'the group of the field opens whatever the group part says');
  const hostile = await rig({ route: { rest: ['system'], params: { field: '__proto__' } } });
  assert.equal(hostile.by['backup.keep'].control.focusCount, 0, 'an odd field name focuses nothing');
});

test('leaving with an unsaved System change asks once (default: stay), discards on a yes; with nothing to lose it goes on at once', async () => {
  const r = await rig();
  assert.equal(r.leave.get()({}), true, 'nothing to lose: no question');
  r.type('research.maxItemsPerSource', '20');
  const answer = r.leave.get()({});
  assert.equal(typeof answer.then, 'function', 'a question');
  assert.equal(await answer, false);
  assert.deepEqual(r.win.confirmAsked, [W.leave]);
  r.win.confirmAnswer = true;
  assert.equal(await r.leave.get()({}), true);
  assert.equal(r.barText(), '', 'the changes are gone');
});

test('Discard puts the saved values back; leaving removes every listener, takes the guard with it, and a late answer draws nothing', async () => {
  const r = await rig();
  r.flip('cloud.enabled');
  r.fire('click', r.act('discard'));
  await flush();
  assert.match(r.barText(), /Changes discarded\./);
  assert.deepEqual(r.puts(), []);
  let release;
  const hold = { promise: new Promise((resolve) => { release = resolve; }) };
  const late = await rig({ hold });
  late.type('backup.keep', '12');
  late.fire('click', late.act('save'));
  await flush();
  const html = late.view.innerHTML;
  const before = { bar: late.bar.innerHTML, say: late.slots['#set-say'].textContent, alert: late.slots['#set-alert'].textContent };
  assert.match(late.barText(), /1 change not saved/, 'the save is on its way and the bar still shows the change');
  late.stop();
  assert.equal(late.counts.removed, late.counts.added, 'every view listener is removed');
  assert.equal(late.winHandlers.size, 0);
  assert.equal(late.leave.get(), null, 'the guard is gone');
  release();
  await flush();
  assert.equal(late.puts().length, 1, 'the save that was sent was answered');
  assert.equal(late.view.innerHTML, html, 'the page was not redrawn');
  assert.equal(late.status.focusCount, 0, 'nothing took focus');
  // The late answer ("Saved", or a refusal) must not be drawn or announced on a page that is gone: the bar and both live lines stay as they were.
  assert.equal(late.bar.innerHTML, before.bar, 'the bar slot was not written again');
  assert.doesNotMatch(late.barText(), /\bSaved\b|Could not|refused/);
  assert.equal(late.slots['#set-say'].textContent, before.say, 'nothing was announced');
  assert.equal(late.slots['#set-alert'].textContent, before.alert, 'no alert was raised');
});

test('a late REFUSAL draws nothing either: no "laptop only" page, no focus, no message on a page that was left', async () => {
  let release;
  const hold = { promise: new Promise((resolve) => { release = resolve; }) };
  const refuse = () => refusal('laptop_only', 403, 'Only the laptop can change settings');
  const late = await rig({ hold, refuse });
  late.type('backup.keep', '12');
  late.fire('click', late.act('save'));
  await flush();
  const html = late.view.innerHTML;
  const before = { bar: late.bar.innerHTML, say: late.slots['#set-say'].textContent, alert: late.slots['#set-alert'].textContent };
  late.stop();
  release();
  await flush();
  assert.equal(late.view.innerHTML, html, 'a page that was left is not turned read-only or written again');
  assert.equal(late.bar.innerHTML, before.bar);
  assert.equal(late.slots['#set-say'].textContent, before.say);
  assert.equal(late.slots['#set-alert'].textContent, before.alert);
  assert.equal(late.status.focusCount, 0);
});
