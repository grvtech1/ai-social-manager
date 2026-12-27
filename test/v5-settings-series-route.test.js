// App v5 (UI3 Settings B3 fix round): the Series list card inside the whole Settings screen, run against stand-in elements and a stand-in app (no browser, no
// network, nothing real). What this proves: the card sits in the System group after Research and is drawn from the one read the page makes (nothing else is
// read on load); it saves on its own with { series } only and never carries a setting of the Save bar (and the Save bar never carries the series); the two never
// write at the same time; an unsaved series change makes the leave guard ask; its deep link only scrolls; a phone sees words and sends nothing; a late answer
// after the page was left draws nothing. What it cannot prove: real focus, real layout (a browser run does).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { seriesDom } from './v5-series-dom-rig.mjs';
import { defaultSettings } from '../src/core/settings.js';

globalThis.document ??= { querySelector: () => null }; // the shared API client reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { settings: W } = await import('../public/v5/strings/en.settings.js');

const T = { timeout: 10000 };
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 10; i += 1) await tick(); };
const SAVED = () => structuredClone(defaultSettings().series);
const coded = (code, status = 403, extra = {}) => Object.assign(new Error('app words that must not show'), { code, status, ...extra });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const merge = (base, patch) => Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(patch)])].map((k) => [k, isObj(base[k]) && isObj(patch[k]) ? merge(base[k], patch[k]) : k in patch ? patch[k] : base[k]]));

function node(doc, extra = {}) {
  const attrs = new Map();
  const n = {
    hidden: false, open: false, dataset: {}, textContent: '', value: '', focusCount: 0, attrs,
    classList: { toggle() {} },
    setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: (k) => attrs.get(k) ?? null, removeAttribute: (k) => attrs.delete(k),
    querySelector: () => null, querySelectorAll: () => [], closest: () => null,
    focus() { n.focusCount += 1; doc.activeElement = n; },
    ...extra,
  };
  return n;
}

/** Mounts the whole screen on stand-ins. The stand-in app keeps `backup.keep` and the series list; a PUT of { series } replaces the list. */
async function rig({ hostname = 'localhost', route = { rest: ['system'], params: {} }, hold = null, fail = null } = {}) {
  const body = node({});
  const doc = { activeElement: body, addEventListener() {}, removeEventListener() {} };
  body.doc = doc;
  const dom = seriesDom(doc);
  const seriesBox = dom.makeBox();
  let app = { backup: { keep: 10 }, series: SAVED() };
  const keyInput = node(doc, { value: '10' });
  const keyErr = node(doc, { hidden: true });
  const keyBox = node(doc, { dataset: { path: 'backup.keep', kind: 'number' } });
  keyBox.querySelector = (sel) => (sel === '.set-err' ? keyErr : sel.startsWith('input:not') ? keyInput : null);
  keyInput.closest = (sel) => (sel === '.set-ctl' ? keyBox : null);
  const bar = node(doc);
  let barHtml = '';
  Object.defineProperty(bar, 'innerHTML', { get: () => barHtml, set: (v) => { barHtml = v; doc.activeElement = body; } });
  const slots = { '#set-bar': bar, '#set-say': node(doc), '#set-alert': node(doc) };
  const status = node(doc);
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  const view = node(doc, {
    innerHTML: '', ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    querySelector(sel) {
      if (sel === '#set-status') return /id="set-status"/.test(barHtml) ? status : null;
      if (sel === '[data-slot="series"]') return seriesBox;
      return slots[sel] ?? null;
    },
    querySelectorAll: (sel) => (sel === '.set-ctl, .set-ro' ? [keyBox] : []),
    contains: (n) => n !== null && n !== body,
  });
  const calls = [];
  const api = async (method, path, payload) => {
    calls.push([method, path, structuredClone(payload)]);
    if (method === 'GET' && path === '/api/settings') return { settings: structuredClone(app), brandMemory: {}, problems: [] };
    if (hold && payload?.series && hold.series) await hold.series.promise;
    if (hold && payload?.backup && hold.bar) await hold.bar.promise;
    if (fail) { const err = fail(payload); if (err) throw err; }
    if (method === 'PUT' && path === '/api/settings') { app = merge(app, payload); if (payload.series) app.series = structuredClone(payload.series); return structuredClone(app); }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const winHandlers = new Map();
  const win = {
    location: { hostname, hash: '#/settings/system' }, confirmAsked: [], confirmAnswer: false,
    CustomEvent, dispatchEvent() {},
    confirm(text) { win.confirmAsked.push(text); return win.confirmAnswer; },
    addEventListener(type, fn) { winHandlers.set(type, fn); }, removeEventListener(type) { winHandlers.delete(type); },
  };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  await flush();
  const fire = (type, target, extra = {}) => { for (const fn of handlers.get(type) ?? []) fn({ target, preventDefault() {}, ...extra }); };
  const act = (name) => node(doc, { closest: (sel) => (sel === '[data-act]' ? { dataset: { act: name } } : null) });
  const draft = () => [...seriesBox.html.matchAll(/data-uid="(s\d+)"[^>]*data-field="id"/g)].map((m) => m[1]);
  return {
    view, doc, dom, seriesBox, win, calls, leave, stop, counts, fire, act, slots, body, status, app: () => app,
    puts: () => calls.filter(([m]) => m === 'PUT'),
    barText: () => barHtml.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
    typeKeep: (text) => { keyInput.value = text; fire('input', keyInput); },
    field: (index, field) => dom.nodes().find((n) => n.dataset.uid === `s${index + 1}` && n.dataset.field === field) ?? null,
    type: (n, value) => { if (n.dataset.field === 'needsDemo') n.checked = value; else n.value = value; fire('input', n); },
    press: (n) => { n.focus(); fire('click', n); },
    goGroup: (id) => fire('click', { closest: (sel) => (sel === '[data-go]' ? { dataset: { go: id } } : null) }),
    foot: () => dom.region('ser-foot')?.html.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim() ?? '',
    draft,
  };
}

const panelOf = (html, id) => html.split('<section class="set-panel"').find((chunk) => chunk.includes(`id="set-p-${id}"`)) ?? '';

test('the card sits in the System group after Research and before Reports, once, and nowhere else', async () => {
  const r = await rig();
  const system = panelOf(r.view.innerHTML, 'system');
  const research = system.indexOf('id="set-c-system-research"');
  const slot = system.indexOf('data-slot="series"');
  const reports = system.indexOf('id="set-c-system-reports"');
  assert.ok(research > 0 && slot > research && reports > slot, 'Research, then the series card, then Reports');
  assert.equal(r.view.innerHTML.split('data-slot="series"').length - 1, 1, 'one slot on the whole page');
  assert.equal(panelOf(r.view.innerHTML, 'rules').includes('data-slot="series"'), false);
  r.stop();
});

test('opening the group reads the settings once and nothing else; the card is drawn from that read (no request of its own, nothing sent)', async () => {
  const r = await rig();
  assert.deepEqual(r.calls, [['GET', '/api/settings', undefined], ['GET', '/api/secrets', undefined]], 'the settings, and which keys are saved (the Kaggle card says when its token is missing)');
  assert.equal(r.seriesBox.frames, 1);
  assert.equal(r.dom.nodes().filter((n) => n.dataset.field === 'name').length, SAVED().length);
  assert.equal(r.barText(), '', 'a series change is not a change of the Save bar');
  r.stop();
});

test('Save series sends ONE request with only { series }; the Save bar still has its own change and sends only that, in its own request', { ...T }, async () => {
  const r = await rig();
  r.typeKeep('12');
  r.type(r.field(0, 'name'), 'New name');
  assert.match(r.barText(), /1 change not saved/, 'only the setting is counted by the bar');
  r.press(r.dom.byFid('save'));
  await flush();
  assert.deepEqual(r.puts().map(([, , b]) => Object.keys(b)), [['series']]);
  assert.equal(r.puts()[0][2].series[0].name, 'New name');
  assert.match(r.barText(), /1 change not saved/, 'the bar still holds its change');
  r.fire('click', r.act('save'));
  await flush();
  assert.deepEqual(r.puts().map(([, , b]) => Object.keys(b)), [['series'], ['backup']]);
  assert.deepEqual(r.puts()[1][2], { backup: { keep: 12 } }, 'the bar sends only its own change');
  assert.equal(r.app().backup.keep, 12);
  assert.equal(r.app().series[0].name, 'New name');
  r.stop();
});

test('the two saves never write at the same time: while one runs the other says to wait and sends nothing', { ...T }, async () => {
  let release;
  const hold = { series: { promise: new Promise((r) => { release = r; }) } };
  const r = await rig({ hold });
  r.typeKeep('12');
  r.type(r.field(0, 'name'), 'New name');
  r.press(r.dom.byFid('save'));
  await flush();
  assert.equal(r.puts().length, 1);
  r.fire('click', r.act('save'));
  await flush();
  assert.equal(r.puts().length, 1, 'the bar waits while the series list saves');
  assert.equal(r.slots['#set-say'].textContent, 'The series list is saving. Try again in a moment.');
  release();
  await flush();
  r.fire('click', r.act('save'));
  await flush();
  assert.equal(r.puts().length, 2, 'then it sends its own change');
  // and the other way round
  let releaseBar;
  const hold2 = { bar: { promise: new Promise((res) => { releaseBar = res; }) } };
  const q = await rig({ hold: hold2 });
  q.typeKeep('12');
  q.type(q.field(0, 'name'), 'New name');
  q.fire('click', q.act('save'));
  await flush();
  assert.equal(q.puts().length, 1);
  q.press(q.dom.byFid('save'));
  await flush();
  assert.equal(q.puts().length, 1, 'the series list waits while the bar saves');
  assert.match(q.foot(), /Another change is being saved\. Try again in a moment\./, 'and it says so, in plain words');
  releaseBar();
  await flush();
  r.stop();
  q.stop();
});

test('an unsaved series change makes the leave guard ask, in the same words as for the Save bar; staying keeps it, leaving drops it', async () => {
  const r = await rig();
  assert.equal(r.leave.get()({}), true, 'nothing is waiting: leaving needs no question');
  r.type(r.field(2, 'format'), 'something else');
  assert.deepEqual(r.win.confirmAsked, []);
  assert.equal(await r.leave.get()({}), false);
  assert.deepEqual(r.win.confirmAsked, [W.leave]);
  assert.equal(r.field(2, 'format').value, 'something else', 'staying leaves what was typed');
  r.win.confirmAnswer = true;
  assert.equal(await r.leave.get()({}), true);
  const formats = r.dom.nodes().filter((n) => n.dataset.field === 'format');
  assert.equal(formats[2].value, SAVED()[2].format, 'leaving drops the typed change: the saved list is back');
  assert.equal(r.leave.get()({}), true, 'nothing is left to lose, so the next change of address is not asked again');
  assert.equal(r.win.confirmAsked.length, 2, 'one question for the first leave, none for the next');
  r.stop();
});

test('its deep link opens the System group, scrolls to the card and sends nothing', async () => {
  const r = await rig({ route: { rest: [], params: { field: 'series' } } });
  assert.deepEqual(r.calls, [['GET', '/api/settings', undefined], ['GET', '/api/secrets', undefined]], 'the settings, and which keys are saved (the Kaggle card says when its token is missing)');
  assert.doesNotMatch(panelOf(r.view.innerHTML, 'system').split('>')[0], /hidden/);
  assert.match(r.view.innerHTML, /data-go="system"[^>]*aria-current="true"/);
  assert.equal(r.dom.card().scrolled, 1);
  assert.equal(r.doc.activeElement, r.dom.card());
  const other = await rig({ route: { rest: ['system'], params: { field: '__proto__' } } });
  assert.equal(other.dom.card().scrolled, 0);
  r.stop();
  other.stop();
});

test('on a phone address the card is words only and nothing is sent', async () => {
  const r = await rig({ hostname: '192.168.0.9' });
  assert.equal(r.dom.nodes().length, 0, 'no box and no button');
  assert.match(r.dom.html(), /On a phone you can read the list/);
  assert.match(r.dom.html(), /AI in Under a Minute/);
  assert.deepEqual(r.calls, [['GET', '/api/settings', undefined]]);
  r.stop();
});

test('when the app says "laptop only" to the series save, the whole page turns read-only and the card becomes words with the typed list kept', { ...T }, async () => {
  const r = await rig({ fail: (body) => (body.series ? coded('laptop_only') : null) });
  r.type(r.field(0, 'name'), 'Typed name');
  r.press(r.dom.byFid('save'));
  await flush();
  assert.equal(r.dom.nodes().length, 0, 'the boxes are gone');
  assert.match(r.dom.html(), /Typed name/, 'what was typed is still on the page, as words');
  assert.match(r.foot(), /Change this at the laptop\./);
  assert.match(r.view.innerHTML, /Change this at the laptop|laptop/i);
  r.stop();
});

test('moving to another group closes a question about a removal; the typed list stays; coming back shows it', async () => {
  const r = await rig();
  r.type(r.field(0, 'name'), 'Typed');
  r.press(r.dom.byFid('remove:s2'));
  assert.ok(r.dom.byFid('confirm'));
  r.goGroup('rules');
  assert.equal(r.dom.byFid('confirm'), null);
  r.goGroup('system');
  assert.equal(r.field(0, 'name').value, 'Typed');
  r.stop();
});

test('a refusal of the series list is named in plain words by item and field, and the Save bar is untouched', { ...T }, async () => {
  const r = await rig({ fail: (body) => (body.series ? coded('validation_failed', 422, { details: [{ path: 'series.1.durationSeconds', message: 'Invalid input: expected int, received number' }] }) : null) });
  r.type(r.field(1, 'name'), 'Second');
  r.press(r.dom.byFid('save'));
  await flush();
  assert.match(r.foot(), /Series 2 \("Second"\): Length in seconds: this value is not accepted\./);
  assert.doesNotMatch(r.foot(), /expected|received|Invalid input/);
  assert.equal(r.barText(), '', 'the bar says nothing about it');
  assert.equal(r.doc.activeElement, r.field(1, 'durationSeconds'));
  r.stop();
});

test('leaving the page removes every listener and takes the guard with it; a late answer to the series save draws nothing', { ...T }, async () => {
  let release;
  const hold = { series: { promise: new Promise((res) => { release = res; }) } };
  const r = await rig({ hold });
  r.type(r.field(0, 'name'), 'Changed');
  r.press(r.dom.byFid('save'));
  await flush();
  const writes = ['ser-top', 'ser-items', 'ser-foot'].map((id) => r.dom.region(id).writes);
  r.stop();
  assert.equal(r.counts.removed, r.counts.added, 'every view listener is removed');
  assert.equal(r.leave.get(), null);
  release();
  await flush();
  assert.deepEqual(['ser-top', 'ser-items', 'ser-foot'].map((id) => r.dom.region(id).writes), writes, 'nothing was drawn after the page was left');
  assert.deepEqual(r.calls.map(([m]) => m), ['GET', 'GET', 'PUT'], 'no read after the page was left');
});
