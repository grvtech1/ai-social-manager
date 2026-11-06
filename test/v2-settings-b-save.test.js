// R4-V2 P7-S2: the save bar's behaviour (settings-b.save.js): save sends only what changed, a bad number blocks the save and says which field,
// a failed save keeps the changes, Ctrl+S, Discard, and the guard against leaving with unsaved changes. Dependency-free; every effect is injected.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const L = await import('../public/v2/features/settings/settings-b.logic.js');
const Save = await import('../public/v2/features/settings/settings-b.save.js');
const { saveBar } = await import('../public/v2/ui/save-bar.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const B = STRINGS.settingsB.bar;

const BASE = () => ({
  settings: { brand: { name: 'AI PopUp' }, production: { voice: { kokoroSpeed: 1.1 } }, publishing: { platforms: ['youtube'] } },
  memory: { doList: [], avoidList: [], vocabulary: [], notes: '' },
});

function rig({ failOn = null, laptop = true } = {}) {
  const calls = [];
  const said = [];
  const log = { painted: [], saved: [], discarded: 0, shown: [], focused: [] };
  const store = L.createEditStore(BASE());
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    if (failOn === path) throw Object.assign(new Error('Brand name is too long.'), { code: 'invalid' });
    if (path === '/api/settings') return structuredClone({ ...BASE().settings, ...body, brand: { ...BASE().settings.brand, ...(body.brand ?? {}) } });
    return structuredClone(body);
  };
  const ctl = Save.createSaveController({
    store, api, say: (kind, text) => said.push([kind, text]),
    paint: (count) => log.painted.push(count), onSaved: (n) => log.saved.push(n), onDiscarded: () => { log.discarded += 1; },
    showStatus: (text, tone) => log.shown.push([tone, text]), focusPath: (p) => log.focused.push(p), laptop,
  });
  return { ctl, store, calls, said, log };
}

// ---------- the bar itself ----------
test('the save bar draws nothing at 0 and says the count on Save (P3 primitive)', () => {
  assert.equal(String(saveBar({ count: 0 })), '');
  assert.match(String(saveBar({ count: 1 })), /Save 1 change</);
  assert.match(String(saveBar({ count: 3 })), /Save 3 changes</);
  assert.match(String(saveBar({ count: 3 })), /data-action="discard"/);
});

test('the controller repaints the bar whenever the count changes, and once at the start', () => {
  const { store, log } = rig();
  assert.deepEqual(log.painted, [0]);
  store.apply('brand.name', 'A');
  store.apply('brand.name', 'AB');
  store.apply('brand.name', 'AI PopUp');
  assert.deepEqual(log.painted, [0, 1, 0]);
});

test('the first change is said politely, the ones after it are not', () => {
  const { store, said } = rig();
  store.apply('brand.name', 'A');
  store.apply('production.voice.kokoroSpeed', 1.2);
  assert.deepEqual(said, [['polite', B.unsaved.one.replace('{n}', '1')]]);
});

// ---------- save ----------
test('save sends only the changed fields, in one PUT, and the page is clean afterwards', async () => {
  const { ctl, store, calls, said, log } = rig();
  store.apply('brand.name', 'New name');
  store.apply('publishing.platforms', ['youtube', 'instagram']);
  assert.equal(await ctl.save(), 'saved');
  assert.deepEqual(calls, [['PUT', '/api/settings', { brand: { name: 'New name' }, publishing: { platforms: ['youtube', 'instagram'] } }]]);
  assert.equal(store.count(), 0);
  assert.deepEqual(log.saved, [2]);
  assert.deepEqual(said.at(-1), ['polite', 'Saved 2 changes.']);
});

test('brand memory goes to its own endpoint, as the whole memory', async () => {
  const { ctl, store, calls } = rig();
  store.apply('memory.notes', 'hello');
  assert.equal(await ctl.save(), 'saved');
  assert.deepEqual(calls, [['PUT', '/api/brand-memory', { doList: [], avoidList: [], vocabulary: [], notes: 'hello' }]]);
});

test('settings and memory in one save: two requests, both rebased', async () => {
  const { ctl, store, calls } = rig();
  store.apply('brand.name', 'N');
  store.apply('memory.notes', 'x');
  await ctl.save();
  assert.deepEqual(calls.map((c) => c[1]), ['/api/settings', '/api/brand-memory']);
  assert.equal(store.count(), 0);
});

test('a number that is not a number blocks the save, names the field and sends nothing', async () => {
  const { ctl, store, calls, said, log } = rig();
  store.apply('production.voice.kokoroSpeed', 'abc', 'number');
  store.apply('brand.name', 'Fine');
  assert.equal(await ctl.save(), 'invalid');
  assert.equal(calls.length, 0);
  assert.equal(store.count(), 2, 'both changes are kept');
  assert.deepEqual(log.focused, ['production.voice.kokoroSpeed']);
  assert.equal(said.at(-1)[0], 'assertive');
  assert.match(said.at(-1)[1], /^Fix 1 field first: Kokoro speed\.$/);
});

test('a failed save keeps every change, says why, and nothing is lost', async () => {
  const { ctl, store, said, log } = rig({ failOn: '/api/settings' });
  store.apply('brand.name', 'Too long');
  assert.equal(await ctl.save(), 'failed');
  assert.equal(store.count(), 1);
  assert.equal(said.at(-1)[0], 'assertive');
  assert.match(said.at(-1)[1], /Settings were not saved\. Brand name is too long\. Your changes are still here\./);
  assert.equal(log.shown.at(-1)[0], 'error');
  assert.deepEqual(log.saved, []);
});

test('settings saved but memory failed: the settings change is done, the memory change stays, and the message says which part failed', async () => {
  const { ctl, store, log, said } = rig({ failOn: '/api/brand-memory' });
  store.apply('brand.name', 'N');
  store.apply('memory.notes', 'x');
  assert.equal(await ctl.save(), 'failed');
  assert.equal(store.count(), 1);
  assert.deepEqual(store.entries().has('memory.notes'), true);
  assert.deepEqual(log.saved, [1], 'the page is told one settings change was saved (the shell re-reads the settings)');
  assert.equal(said.at(-1)[0], 'assertive');
  assert.match(said.at(-1)[1], /^Your settings were saved, but your brand memory was not\./);
  assert.match(said.at(-1)[1], /Brand name is too long\./);
  assert.match(said.at(-1)[1], /Your brand memory changes are still here\.$/);
  assert.ok(!/Settings were not saved/.test(said.at(-1)[1]));
  assert.equal(log.shown.at(-1)[0], 'error');
});

test('only the brand memory changed and it failed: the message names the brand memory, not the settings', async () => {
  const { ctl, store, said, log } = rig({ failOn: '/api/brand-memory' });
  store.apply('memory.notes', 'x');
  assert.equal(await ctl.save(), 'failed');
  assert.match(said.at(-1)[1], /^Brand memory was not saved\. Brand name is too long\. Your changes are still here\.$/);
  assert.deepEqual(log.saved, [], 'nothing was saved');
});

test('two saves at once are one (a double click or Ctrl+S held down)', async () => {
  const { ctl, store, calls } = rig();
  store.apply('brand.name', 'N');
  const [a, b] = await Promise.all([ctl.save(), ctl.save()]);
  assert.deepEqual([a, b].sort(), ['busy', 'saved']);
  assert.equal(calls.length, 1);
});

test('save with nothing to save says so politely and sends nothing', async () => {
  const { ctl, calls, said } = rig();
  assert.equal(await ctl.save(), 'nothing');
  assert.equal(calls.length, 0);
  assert.deepEqual(said.at(-1), ['polite', B.nothing]);
});

test('a phone cannot save: the controller refuses before any request', async () => {
  const { ctl, store, calls } = rig({ laptop: false });
  store.apply('brand.name', 'N');
  assert.equal(await ctl.save(), 'readonly');
  assert.equal(calls.length, 0);
});

// ---------- discard and keys ----------
test('discard throws the changes away quietly and tells the page to redraw', () => {
  const { ctl, store, log, said } = rig();
  store.apply('brand.name', 'N');
  ctl.discard();
  assert.equal(store.count(), 0);
  assert.equal(log.discarded, 1);
  assert.deepEqual(said.at(-1), ['polite', B.discarded]);
});

test('Ctrl+S and Cmd+S save and are kept from the browser; plain S, Shift+Ctrl+S and Alt+Ctrl+S are not ours', async () => {
  const { ctl, store, calls } = rig();
  store.apply('brand.name', 'N');
  const ev = (init) => ({ key: 's', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...init });
  const plain = ev({}); const shift = ev({ ctrlKey: true, shiftKey: true }); const alt = ev({ ctrlKey: true, altKey: true });
  for (const e of [plain, shift, alt]) assert.equal(ctl.onKeydown(e), false);
  assert.ok(!plain.prevented && !shift.prevented && !alt.prevented);
  const ctrl = ev({ ctrlKey: true });
  assert.equal(ctl.onKeydown(ctrl), true);
  assert.ok(ctrl.prevented);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
  const meta = ev({ metaKey: true, key: 'S' });
  assert.equal(ctl.onKeydown(meta), true);
  assert.ok(meta.prevented);
});

// ---------- leaving the page ----------
// A change of address without a click is held by the ROUTER (test/v2-router-leave.test.js proves the router side: asked before anything is destroyed,
// a veto puts the address back, an accept routes once). Here: what the page's guard answers.
const { createLeaveRegistry } = await import('../public/v2/core/leave-guard.js');
function targets() {
  const map = new Map();
  const t = (name) => ({ addEventListener: (type, fn) => map.set(`${name}:${type}`, fn), removeEventListener: (type) => map.delete(`${name}:${type}`) });
  return { map, doc: t('doc'), win: t('win') };
}
const click = (href) => ({ target: { closest: (sel) => (sel.includes('href') ? { getAttribute: () => href } : null) }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } });
const settle = () => new Promise((res) => setImmediate(res));

function guardRig({ answer = false, hold = null, hash = '#/settings/voice' } = {}) {
  const store = L.createEditStore(BASE());
  const { map, doc, win } = targets();
  const registry = createLeaveRegistry();
  const went = [];
  const asked = [];
  const ask = () => { asked.push(1); return hold ? hold.promise : Promise.resolve(answer); };
  const off = Save.guardLeaving({ store, ask, go: (h) => went.push(h), doc, win, currentHash: () => hash, leave: registry.set });
  return { store, map, went, asked, off, registry, guard: () => registry.get() };
}

test('with unsaved changes, clicking a link to another page asks first (default answer: stay) and only leaves on yes', async () => {
  const r = guardRig();
  const onClick = r.map.get('doc:click');
  assert.ok(onClick && r.map.get('win:beforeunload'));

  const free = click('#/videos');
  onClick(free);
  assert.ok(!free.prevented, 'nothing to lose: the link works');

  r.store.apply('brand.name', 'N');
  const held = click('#/videos');
  onClick(held);
  assert.ok(held.prevented && held.stopped);
  await settle();
  assert.deepEqual(r.went, [], 'the answer was no');

  r.off();
  const yes = guardRig({ answer: true });
  yes.store.apply('brand.name', 'N');
  yes.map.get('doc:click')(click('#/videos'));
  await settle();
  assert.deepEqual(yes.went, ['#/videos']);
  assert.equal(yes.store.count(), 0, 'leaving drops the changes, so the guard does not ask twice');
});

test('a link to the page you are on, and a link that is not an app address, are never held', () => {
  const r = guardRig();
  r.store.apply('brand.name', 'N');
  const onClick = r.map.get('doc:click');
  for (const href of ['#/settings/voice', '#view', 'https://example.com', null]) {
    const ev = click(href);
    onClick(ev);
    assert.ok(!ev.prevented, String(href));
  }
});

test('closing the tab with unsaved changes asks the browser to warn; with none it does not', () => {
  const r = guardRig({ answer: true, hash: '' });
  const before = r.map.get('win:beforeunload');
  const clean = { prevented: false, preventDefault() { this.prevented = true; } };
  before(clean);
  assert.ok(!clean.prevented);
  r.store.apply('brand.name', 'N');
  const dirty = { prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } };
  before(dirty);
  assert.ok(dirty.prevented);
});

// ---------- a change of address without a click: G+letter, Ctrl+K "Go to", N, browser Back and Forward ----------
test('the page registers a leave guard with the router, and the guard is gone when the page is closed', () => {
  const r = guardRig();
  assert.equal(typeof r.guard(), 'function', 'the router has something to ask');
  r.off();
  assert.equal(r.guard(), null, 'closing the page removes it');
  assert.equal(r.map.size, 0, 'and both listeners');
});

test('the page no longer listens for hashchange itself (a capture listener on window cannot run before the router)', () => {
  const r = guardRig();
  assert.ok(!r.map.has('win:hashchange'));
});

test('with nothing to lose the guard answers true at once, without a question', () => {
  const r = guardRig();
  assert.equal(r.guard()({ from: '#/settings/voice', to: '#/videos' }), true);
  assert.equal(r.asked.length, 0);
});

test('with unsaved changes the guard asks (default: stay); a no keeps the changes, a yes drops them and lets the router go', async () => {
  const no = guardRig({ answer: false });
  no.store.apply('brand.name', 'N');
  assert.equal(await no.guard()({ from: '#/settings/voice', to: '#/videos' }), false);
  assert.equal(no.asked.length, 1);
  assert.equal(no.store.count(), 1, 'what he typed is still there');
  const yes = guardRig({ answer: true });
  yes.store.apply('brand.name', 'N');
  assert.equal(await yes.guard()({ from: '#/settings/voice', to: '#/videos' }), true);
  assert.equal(yes.store.count(), 0, 'the changes are dropped, so the next change of address is not asked about');
  assert.deepEqual(yes.went, [], 'the router goes to the address, not this guard');
});

test('one question at a time: while a click question is open, a change of address is answered "stay" without a second dialog', async () => {
  let release;
  const hold = { promise: new Promise((res) => { release = res; }) };
  const r = guardRig({ hold });
  r.store.apply('brand.name', 'N');
  r.map.get('doc:click')(click('#/videos'));
  assert.equal(r.asked.length, 1);
  assert.equal(await r.guard()({ from: '#/settings/voice', to: '#/ideas' }), false);
  assert.equal(r.asked.length, 1, 'no second question');
  release(true);
  await settle();
  assert.deepEqual(r.went, ['#/videos'], 'the click question still gets its answer');
  assert.equal(r.store.count(), 0);
});

test('a question that is open blocks a second one from the router too, and the next one is possible after the answer', async () => {
  let release;
  const r = guardRig({ hold: { promise: new Promise((res) => { release = res; }) } });
  r.store.apply('brand.name', 'N');
  const first = r.guard()({ from: '#/settings/voice', to: '#/videos' });
  assert.equal(await r.guard()({ from: '#/settings/voice', to: '#/ideas' }), false);
  release(false);
  assert.equal(await first, false);
  assert.equal(r.asked.length, 1);
});
