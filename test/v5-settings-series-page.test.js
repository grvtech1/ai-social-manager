// App v5 (UI3 Settings B3 fix round): the Series list card's live side in the page, on stand-in elements and a stand-in app (no browser, no network). What this
// proves: the frame is written once, typing never draws the boxes again (the box being typed in is the same element before and after), Add moves focus to the new
// code, Remove asks with focus on Cancel (Esc and Cancel put focus back, Confirm moves it to Add), Save keeps focus on its button and sends one request, a refusal
// moves focus to the field it names, a phone gets words only, a deep link only scrolls, and leaving removes every listener and silences a late answer.
// What it cannot prove: real focus, real layout, the real confirm look (a browser run does).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSeries } from '../public/v5/features/settings/series.page.js';
import { seriesDom } from './v5-series-dom-rig.mjs';
import { defaultSettings } from '../src/core/settings.js';

const T = { timeout: 10000 };
const HOSTILE = '"><img src=x onerror=alert(1)>';
const SAVED = () => structuredClone(defaultSettings().series);
const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 8; i += 1) await tick(); };
const coded = (code, status = 403, extra = {}) => Object.assign(new Error('app words that must not show'), { code, status, ...extra });

function rig({ phone = false, initial = SAVED(), fail = null, hold = null, blocked = false, series = SAVED() } = {}) {
  const doc = { activeElement: null, body: { name: 'body' } };
  doc.activeElement = doc.body;
  const dom = seriesDom(doc);
  const box = dom.makeBox();
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  const view = {
    querySelector: (sel) => (sel === '[data-slot="series"]' ? box : null),
    addEventListener() {}, removeEventListener() {},
  };
  const app = { series: structuredClone(series) };
  const calls = [];
  const flags = { phone, blocked, alive: true, reloads: 0, phones: 0 };
  const request = async (method, path, body) => {
    calls.push([method, path, structuredClone(body)]);
    if (method === 'GET') return { settings: { series: structuredClone(app.series) } };
    if (hold) await hold.promise;
    if (fail) { const err = fail(body); if (err) throw err; }
    app.series = structuredClone(body.series);
    return { ok: true };
  };
  const listen = (type, fn) => { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); return () => { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); }; };
  const part = mountSeries({
    view, doc, request, listen: (type, fn) => { listen(type, fn); }, isAlive: () => flags.alive, reload: () => { flags.reloads += 1; },
    initial, phone: () => flags.phone, onPhone: () => { flags.phone = true; flags.phones += 1; }, blocked: () => flags.blocked,
  });
  const fire = (type, target, extra = {}) => { for (const fn of handlers.get(type) ?? []) fn({ target, preventDefault() {}, ...extra }); };
  return {
    doc, dom, box, part, calls, app, flags, counts, handlers, fire,
    puts: () => calls.filter(([m]) => m === 'PUT'),
    press: (node) => { node.focus(); fire('click', node); },
    type: (node, value) => { if (node.dataset.field === 'needsDemo') node.checked = value; else node.value = value; fire('input', node); },
    field: (index, field) => dom.field(index, field, part.state().draft),
    foot: () => dom.region('ser-foot').html.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(),
  };
}

test('mounting writes the frame once and fills the three regions; it sends nothing and reads nothing; the part says nothing is unsaved', () => {
  const r = rig();
  assert.equal(r.box.frames, 0, 'nothing is drawn until the page draws it');
  r.part.redraw();
  assert.equal(r.box.frames, 1);
  assert.deepEqual(r.calls, []);
  assert.match(r.box.html, /id="ser-card"/);
  assert.equal(r.dom.region('ser-items').nodes.filter((n) => n.dataset.field === 'name').length, SAVED().length);
  assert.equal(r.part.dirty(), false);
  assert.equal(r.part.busy(), false);
  r.part.redraw();
  assert.equal(r.box.frames, 1, 'drawing again does not write the frame again');
  assert.equal(r.dom.region('ser-items').writes, 1, 'a region whose list did not change is not written again');
});

test('typing never draws the boxes again: the box being typed in is the same element, nothing is written, and the list becomes unsaved', () => {
  const r = rig();
  r.part.redraw();
  const name = r.field(0, 'name');
  name.focus();
  const writes = ['ser-top', 'ser-items', 'ser-foot'].map((id) => r.dom.region(id).writes);
  r.type(name, 'A typed name');
  r.type(r.field(1, 'durationSeconds'), '77');
  r.type(r.field(2, 'pillar'), 'news');
  r.type(r.field(3, 'needsDemo'), true);
  assert.deepEqual(['ser-top', 'ser-items', 'ser-foot'].map((id) => r.dom.region(id).writes), writes, 'no region was written');
  assert.equal(r.field(0, 'name'), name, 'the same element');
  assert.equal(r.doc.activeElement, name, 'focus stays in the box');
  assert.equal(r.part.dirty(), true);
  assert.deepEqual(r.calls, []);
  r.fire('change', name);
  assert.equal(r.part.dirty(), true, 'a change event after an input event is the same edit');
});

test('typing while a message is shown clears the message but never draws the boxes again: the box being typed in stays the same element', () => {
  const r = rig();
  r.part.redraw();
  r.press(r.dom.byFid('save'));
  assert.match(r.foot(), /No changes to save|nothing/i, 'a message is on screen');
  const name = r.field(0, 'name');
  name.focus();
  const writes = r.dom.region('ser-items').writes;
  r.type(name, 'Typed while a message shows');
  assert.equal(r.part.state().message, null, 'typing clears the message');
  assert.equal(r.dom.region('ser-items').writes, writes, 'the list was not written again');
  assert.equal(r.field(0, 'name'), name, 'the same element');
  assert.equal(r.doc.activeElement, name, 'focus stays in the box');
});

test('a kind and a "needs a demo" box that report only a change event (no input event) are read into the draft too', () => {
  const r = rig();
  r.part.redraw();
  const kind = r.field(0, 'pillar');
  kind.value = 'experiment';
  r.fire('change', kind);
  const demo = r.field(1, 'needsDemo');
  demo.checked = true;
  r.fire('change', demo);
  assert.equal(r.part.state().draft[0].pillar, 'experiment');
  assert.equal(r.part.state().draft[1].needsDemo, true);
  assert.equal(r.part.dirty(), true);
});

test('Add draws the new series, moves focus to its code, and says so; the list is unsaved; nothing is sent', () => {
  const r = rig();
  r.part.redraw();
  r.press(r.dom.byFid('add'));
  const code = r.field(SAVED().length, 'id');
  assert.ok(code, 'a new series is drawn at the end');
  assert.equal(r.doc.activeElement, code);
  assert.match(r.foot(), /Series 8 added at the end of the list/);
  assert.equal(r.part.dirty(), true);
  assert.deepEqual(r.calls, []);
});

test('Remove asks first with focus on Cancel; Esc and Cancel put focus back on the Remove button; Confirm removes and puts focus on Add; a double click on Confirm removes one', () => {
  const r = rig();
  r.part.redraw();
  const remove = r.dom.byFid(`remove:${r.part.state().draft[2].uid}`);
  r.press(remove);
  assert.equal(r.doc.activeElement, r.dom.byFid('cancel'), 'the question starts on Cancel');
  assert.ok(r.dom.byFid('confirm'));
  r.fire('keydown', r.doc.activeElement, { key: 'Escape' });
  assert.equal(r.dom.byFid('cancel'), null, 'Esc closes the question');
  assert.equal(r.doc.activeElement, r.dom.byFid(`remove:${r.part.state().draft[2].uid}`), 'focus is back on the button that opened it');
  assert.equal(r.part.state().draft.length, SAVED().length);
  r.press(r.dom.byFid(`remove:${r.part.state().draft[2].uid}`));
  r.press(r.dom.byFid('cancel'));
  assert.equal(r.doc.activeElement, r.dom.byFid(`remove:${r.part.state().draft[2].uid}`), 'Cancel puts focus back too');
  r.press(r.dom.byFid(`remove:${r.part.state().draft[2].uid}`));
  const confirm = r.dom.byFid('confirm');
  confirm.focus();
  r.fire('click', confirm);
  r.fire('click', confirm);
  assert.equal(r.part.state().draft.length, SAVED().length - 1, 'one removal');
  assert.equal(r.doc.activeElement, r.dom.byFid('add'));
  assert.deepEqual(r.calls, [], 'removing sends nothing');
  r.fire('keydown', r.dom.byFid('add'), { key: 'Escape' });
  assert.equal(r.part.state().draft.length, SAVED().length - 1, 'Esc with no question open does nothing');
});

test('Save sends one request with only { series }, focus stays on the Save button through the redraws, and the message and list are what was read back', { ...T }, async () => {
  const r = rig();
  r.part.redraw();
  r.type(r.field(0, 'name'), HOSTILE);
  const save = r.dom.byFid('save');
  r.press(save);
  r.press(r.dom.byFid('save'));
  await flush();
  assert.equal(r.puts().length, 1);
  assert.deepEqual(Object.keys(r.puts()[0][2]), ['series']);
  assert.equal(r.puts()[0][2].series[0].name, HOSTILE);
  assert.deepEqual(r.calls.map(([m]) => m), ['PUT', 'GET']);
  assert.match(r.foot(), /Series saved\. The list now has 7 series\./);
  assert.equal(r.doc.activeElement, r.dom.byFid('save'), 'focus is on the Save button again after the foot was drawn');
  assert.equal(r.part.dirty(), false);
  assert.equal(r.field(0, 'name').value, HOSTILE, 'the saved name is shown as read back');
  assert.doesNotMatch(r.dom.html(), /<img/);
});

test('a refusal moves focus to the field it names and the message is an alert; a problem found here sends nothing', { ...T }, async () => {
  const r = rig({ fail: () => coded('validation_failed', 422, { problems: ['series.1.durationSeconds'] }) });
  r.part.redraw();
  r.type(r.field(1, 'name'), 'Second');
  r.press(r.dom.byFid('save'));
  await flush();
  assert.match(r.dom.region('ser-foot').html, /role="alert"/);
  assert.match(r.foot(), /Series 2 \("Second"\): Length in seconds: this value is not accepted\./);
  assert.equal(r.doc.activeElement, r.field(1, 'durationSeconds'));
  assert.equal(r.field(1, 'name').value, 'Second', 'what was typed stays in its box');
  const bad = rig();
  bad.part.redraw();
  bad.type(bad.field(2, 'id'), 'Bad Id');
  bad.press(bad.dom.byFid('save'));
  await flush();
  assert.deepEqual(bad.calls, []);
  assert.equal(bad.doc.activeElement, bad.field(2, 'id'));
  assert.match(bad.foot(), /Series 3 \("AI News: What Actually Changed\?"\): Code: use 2 to 40 small letters, numbers or dashes\./);
});

test('Discard changes puts the saved list back in the boxes; nothing is sent', () => {
  const r = rig();
  r.part.redraw();
  r.type(r.field(0, 'name'), 'Changed');
  r.press(r.dom.byFid('revert'));
  assert.equal(r.field(0, 'name').value, SAVED()[0].name);
  assert.equal(r.part.dirty(), false);
  assert.deepEqual(r.calls, []);
  assert.match(r.foot(), /Changes discarded/);
});

test('a press that is not on the card, or on a name that is not on the list, does nothing', () => {
  const r = rig();
  r.part.redraw();
  for (const act of ['add', 'save', 'revert', 'retry']) r.fire('click', { closest: (sel) => (sel === '[data-ser]' ? { dataset: { ser: act } } : null) });
  r.fire('click', { closest: () => null });
  assert.equal(r.part.state().draft.length, SAVED().length, 'a press on an element that is not in the card added nothing');
  assert.equal(r.part.state().message, null, 'and said nothing');
  for (const odd of ['__proto__', 'constructor', 'toString', '../x', 'SAVE', '']) {
    const node = r.dom.nodes()[0];
    node.dataset.ser = odd;
    r.fire('click', node);
  }
  assert.deepEqual(r.calls, []);
  assert.equal(r.part.dirty(), false);
});

test('a phone gets words only; nothing a phone could press exists, and a stale press sends nothing', () => {
  const r = rig({ phone: true });
  r.part.redraw();
  assert.equal(r.dom.nodes().length, 0, 'no box and no button anywhere');
  assert.match(r.dom.html(), /On a phone you can read the list/);
  assert.equal(r.part.dirty(), false);
  r.fire('click', { closest: (sel) => (sel === '[data-ser]' ? { dataset: { ser: 'save' } } : null) });
  assert.deepEqual(r.calls, []);
});

test('when the app says "laptop only" the card turns into words and says so', { ...T }, async () => {
  const r = rig({ fail: () => coded('laptop_only', 403) });
  r.part.redraw();
  r.type(r.field(0, 'name'), 'Changed');
  r.press(r.dom.byFid('save'));
  await flush();
  assert.equal(r.flags.phones, 1, 'the page is told');
  r.part.redraw();
  assert.equal(r.dom.nodes().length, 0, 'the boxes are gone');
  assert.match(r.foot(), /Change this at the laptop\./);
});

test('while another part of the page has a request running, Save sends nothing', { ...T }, async () => {
  const r = rig({ blocked: true });
  r.part.redraw();
  r.type(r.field(0, 'name'), 'Changed');
  r.press(r.dom.byFid('save'));
  await flush();
  assert.deepEqual(r.calls, []);
  assert.equal(r.part.busy(), false);
});

test('a deep link only scrolls to the card and puts focus on it: nothing is sent and nothing is read', () => {
  const r = rig();
  r.part.show('series');
  assert.equal(r.dom.card().scrolled, 1);
  assert.equal(r.doc.activeElement, r.dom.card());
  assert.deepEqual(r.calls, []);
  const other = rig();
  other.part.show('nothing');
  other.part.show();
  assert.equal(other.dom.card().scrolled, 0);
  assert.deepEqual(other.calls, []);
  assert.equal(other.box.frames, 1);
});

test('moving to another group closes a question that is open but keeps what was typed', () => {
  const r = rig();
  r.part.redraw();
  r.type(r.field(0, 'name'), 'Typed');
  r.press(r.dom.byFid(`remove:${r.part.state().draft[1].uid}`));
  assert.ok(r.dom.byFid('confirm'));
  r.part.close();
  assert.equal(r.dom.byFid('confirm'), null);
  assert.equal(r.part.dirty(), true);
  assert.equal(r.field(0, 'name').value, 'Typed');
});

test('leaving: a late answer draws nothing and moves nothing, and a press after the page was left does nothing', { ...T }, async () => {
  let release;
  const hold = { promise: new Promise((resolve) => { release = resolve; }) };
  const r = rig({ hold });
  r.part.redraw();
  assert.ok(r.counts.added >= 3, 'click, input and keydown at least are listened to (the page removes them when it is left)');
  r.type(r.field(0, 'name'), 'Changed');
  r.press(r.dom.byFid('save'));
  await flush();
  const writes = ['ser-top', 'ser-items', 'ser-foot'].map((id) => r.dom.region(id).writes);
  const active = r.doc.activeElement;
  r.flags.alive = false;
  r.part.destroy();
  release();
  await flush();
  assert.deepEqual(['ser-top', 'ser-items', 'ser-foot'].map((id) => r.dom.region(id).writes), writes, 'nothing was drawn');
  assert.equal(r.doc.activeElement, active);
  assert.deepEqual(r.calls.map(([m]) => m), ['PUT'], 'no read after the page was left');
  r.fire('click', r.dom.byFid('add'));
  assert.equal(r.part.state().draft.length, SAVED().length, 'a press after the page was left does nothing');
});
