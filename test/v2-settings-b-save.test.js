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
function targets() {
  const map = new Map();
  const t = (name) => ({ addEventListener: (type, fn) => map.set(`${name}:${type}`, fn), removeEventListener: (type) => map.delete(`${name}:${type}`) });
  return { map, doc: t('doc'), win: t('win') };
}
const click = (href) => ({ target: { closest: (sel) => (sel.includes('href') ? { getAttribute: () => href } : null) }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } });

test('with unsaved changes, clicking a link to another page asks first (default answer: stay) and only leaves on yes', async () => {
  const store = L.createEditStore(BASE());
  const { map, doc, win } = targets();
  const went = [];
  let answer = false;
  const off = Save.guardLeaving({ store, ask: async () => answer, go: (h) => went.push(h), doc, win, currentHash: () => '#/settings/voice' });
  const onClick = map.get('doc:click');
  assert.ok(onClick && map.get('win:beforeunload'));

  const free = click('#/videos');
  onClick(free);
  assert.ok(!free.prevented, 'nothing to lose: the link works');

  store.apply('brand.name', 'N');
  const held = click('#/videos');
  onClick(held);
  assert.ok(held.prevented && held.stopped);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(went, [], 'the answer was no');

  answer = true;
  onClick(click('#/videos'));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(went, ['#/videos']);
  assert.equal(store.count(), 0, 'leaving drops the changes, so the guard does not ask twice');

  off();
  assert.equal(map.size, 0, 'the guard removes itself');
});

test('a link to the page you are on, and a link that is not an app address, are never held', () => {
  const store = L.createEditStore(BASE());
  store.apply('brand.name', 'N');
  const { map, doc, win } = targets();
  Save.guardLeaving({ store, ask: async () => false, go() {}, doc, win, currentHash: () => '#/settings/voice' });
  const onClick = map.get('doc:click');
  for (const href of ['#/settings/voice', '#view', 'https://example.com', null]) {
    const ev = click(href);
    onClick(ev);
    assert.ok(!ev.prevented, String(href));
  }
});

test('closing the tab with unsaved changes asks the browser to warn; with none it does not', () => {
  const store = L.createEditStore(BASE());
  const { map, doc, win } = targets();
  Save.guardLeaving({ store, ask: async () => true, go() {}, doc, win, currentHash: () => '' });
  const before = map.get('win:beforeunload');
  const clean = { prevented: false, preventDefault() { this.prevented = true; } };
  before(clean);
  assert.ok(!clean.prevented);
  store.apply('brand.name', 'N');
  const dirty = { prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } };
  before(dirty);
  assert.ok(dirty.prevented);
});

// ---------- a change of the address without a click: G+letter, Ctrl+K "Go to", N, browser Back and Forward ----------
const hashEvent = (from, to) => ({ oldURL: `http://127.0.0.1:8787/${from}`, newURL: `http://127.0.0.1:8787/${to}`, stopped: false, stopImmediatePropagation() { this.stopped = true; } });

function hashRig({ answer = false } = {}) {
  const store = L.createEditStore(BASE());
  const { map, doc, win } = targets();
  const went = [];
  const restored = [];
  const asked = [];
  let release = null;
  const ask = () => { asked.push(1); return release ? release.promise : Promise.resolve(answer); };
  const off = Save.guardLeaving({ store, ask, go: (h) => went.push(h), restore: (h) => restored.push(h), doc, win, currentHash: () => '#/settings/voice' });
  return { store, map, went, restored, asked, off, onHash: map.get('win:hashchange'), hold(p) { release = p; } };
}

test('with unsaved changes, a hash change that is not a click is held before the router sees it: the old address is put back and the question is asked', async () => {
  const r = hashRig();
  assert.ok(r.onHash, 'the guard listens for hashchange');
  const clean = hashEvent('#/settings/voice', '#/videos');
  r.onHash(clean);
  assert.ok(!clean.stopped, 'nothing to lose: the router goes on');
  r.store.apply('brand.name', 'N');
  const ev = hashEvent('#/settings/voice?tab=captions', '#/inbox');
  r.onHash(ev);
  assert.ok(ev.stopped, 'the router and the other listeners never hear of it');
  assert.deepEqual(r.restored, ['#/settings/voice?tab=captions'], 'the address that was open is put back, with its tab');
  await new Promise((res) => setImmediate(res));
  assert.equal(r.asked.length, 1);
  assert.deepEqual(r.went, [], 'the answer was no: we stay');
  assert.equal(r.store.count(), 1);
});

test('a yes drops the changes and goes to the address that was asked for; a second hash change while the question is open asks nothing more and is held too', async () => {
  let resolve;
  const r = hashRig();
  r.hold({ promise: new Promise((res) => { resolve = res; }) });
  r.store.apply('brand.name', 'N');
  r.onHash(hashEvent('#/settings/voice', '#/videos'));
  const second = hashEvent('#/settings/voice', '#/ideas');
  r.onHash(second);
  assert.ok(second.stopped);
  assert.equal(r.asked.length, 1, 'one question at a time');
  resolve(true);
  await new Promise((res) => setImmediate(res));
  await new Promise((res) => setImmediate(res));
  assert.deepEqual(r.went, ['#/videos']);
  assert.equal(r.store.count(), 0);
  const after = hashEvent('#/settings/voice', '#/videos');
  r.onHash(after);
  assert.ok(!after.stopped, 'with nothing to lose the router goes on');
});

// With the Navigation API (navigation.currentEntry.index) the guard undoes the move itself, so the history keeps every entry:
// a new page is undone with history.go(-1) (the entry stays as a forward entry, nothing is overwritten), Back with go(+1), Forward with go(-1).
function navRig() {
  const store = L.createEditStore(BASE());
  const { map, doc, win } = targets();
  const nav = { index: 3, traversed: [], restored: [], went: [], asked: 0 };
  const off = Save.guardLeaving({
    store, ask: async () => { nav.asked += 1; return false; }, go: (h) => nav.went.push(h), restore: (h) => nav.restored.push(h),
    index: () => nav.index, traverse: (delta) => { nav.traversed.push(delta); nav.index += delta; }, doc, win, currentHash: () => '#/settings/voice',
  });
  store.apply('brand.name', 'N');
  return { nav, store, onHash: map.get('win:hashchange'), off };
}
const settle = () => new Promise((res) => setImmediate(res));

test('a new page (G+letter, Ctrl+K, N): the move is undone with history.go(-1), nothing is overwritten, and the undo itself is not asked about', async () => {
  const r = navRig();
  r.nav.index = 4; // the push made entry 4
  const ev = hashEvent('#/settings/voice', '#/videos');
  r.onHash(ev);
  assert.ok(ev.stopped);
  assert.deepEqual(r.nav.traversed, [-1]);
  assert.deepEqual(r.nav.restored, [], 'no replaceState: no duplicate entry');
  assert.equal(r.nav.index, 3);
  const undo = hashEvent('#/videos', '#/settings/voice'); // the event our own go() causes
  r.onHash(undo);
  assert.ok(undo.stopped, 'the router never sees our own undo');
  await settle();
  assert.equal(r.nav.asked, 1, 'one question, not two');
  assert.deepEqual(r.nav.traversed, [-1], 'the undo is not undone again');
});

test('Back and Forward are undone the other way round; the entry that was left is never overwritten', async () => {
  const back = navRig();
  back.nav.index = 2; // Back
  back.onHash(hashEvent('#/settings/voice', '#/today'));
  assert.deepEqual(back.nav.traversed, [1], 'forward again by one');
  assert.deepEqual(back.nav.restored, []);
  const fwd = navRig();
  fwd.nav.index = 4; // Forward
  fwd.onHash(hashEvent('#/settings/voice', '#/ideas'));
  assert.deepEqual(fwd.nav.traversed, [-1], 'back again by one');
});

test('a hash change that is not the undo we expect is held like any other (a stale flag cannot swallow a real move)', async () => {
  const r = navRig();
  r.nav.index = 4;
  r.onHash(hashEvent('#/settings/voice', '#/videos'));
  // the undo never came; the next real move arrives instead
  r.nav.index = 4;
  const next = hashEvent('#/settings/voice', '#/ideas');
  r.onHash(next);
  assert.ok(next.stopped);
  assert.deepEqual(r.nav.traversed, [-1, -1], 'it is undone and asked about');
});

test('without the Navigation API the guard falls back to putting the old address back with replaceState', () => {
  const r = hashRig();
  r.store.apply('brand.name', 'N');
  r.onHash(hashEvent('#/settings/voice', '#/inbox'));
  assert.deepEqual(r.restored, ['#/settings/voice']);
});

test('the guard removes the hashchange listener with the others', () => {
  const r = hashRig();
  assert.ok(r.map.has('win:hashchange'));
  r.off();
  assert.equal(r.map.size, 0);
});
