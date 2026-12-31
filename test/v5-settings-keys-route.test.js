// App v5 (UI3 Settings slice C1, keys): the keys part inside the Settings screen (settings.route.js -> settings.page.js), next to the accounts part, on
// stand-in elements. What this proves: opening the Accounts group reads the keys once (and again each visit), and no other group does; a key press
// never goes through the Save bar (no PUT /api/settings); a deep link to a key only focuses its field; a phone address reads the list and draws no field;
// "laptop only" from the app limits the page; moving to another group empties every typed key and closes a confirm; the accounts part and the keys part
// never have a request running at the same time; leaving removes what the group added and a late answer draws nothing.
// What it cannot prove: real layout, real focus, a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { SECRET_DEFS } from '../src/core/secrets.js';
import { accountsDom } from './v5-accounts-dom-rig.mjs';
import { seriesDom } from './v5-series-dom-rig.mjs';
import { defaultSettings } from '../src/core/settings.js';

globalThis.document ??= { querySelector: () => null }; // the shared request code reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { keys: K } = await import('../public/v5/strings/en.keys.js');
const { settings: W } = await import('../public/v5/strings/en.settings.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 16; i += 1) await tick(); };

const FAKE = 'fake-key-not-real';
const FAKE2 = 'fake-key-two-not-real';
const refusal = (code, status = 403) => Object.assign(new Error(`RAW-WORDS-OF-THE-APP-SENTINEL ${FAKE}`), { code, status });

function rig({ hostname = 'localhost', route = { rest: ['accounts'], params: {} }, saved = ['openai_api_key'], rule = null, holdDisconnect = null, withSeries = false } = {}) {
  const doc = { activeElement: null, body: { name: 'body' }, addEventListener() {}, removeEventListener() {} };
  doc.activeElement = doc.body;
  const domA = accountsDom(doc);
  const domK = accountsDom(doc);
  let boxA = domA.makeBox();
  let boxK = domK.makeBox();
  const domS = seriesDom(doc); // the Series list card of System, which is written into the same page
  let boxS = domS.makeBox();
  let liveSeries = structuredClone(defaultSettings().series);
  const store = new Map(saved.map((name) => [name, '2026-11-08T10:00:00Z']));
  const accounts = {
    youtube: { status: 'connected', clientConfigured: true, account_name: 'My Channel' }, instagram: { status: 'disconnected', appConfigured: true, signInPossible: false },
    facebook: { status: 'disconnected', appConfigured: true }, mode: 'auto',
  };
  const rowOf = (name) => ({ name, label: 'x', group: 'AI', hint: null, internal: Boolean(SECRET_DEFS[name].internal), configured: store.has(name), updatedAt: store.get(name) ?? null, scheme: store.has(name) ? 'dpapi-currentuser' : null });
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body === undefined ? undefined : structuredClone(body)]);
    if (method === 'GET' && path === '/api/settings') return { settings: { engineReels: { enabled: true }, ...(withSeries ? { series: structuredClone(liveSeries) } : {}) }, brandMemory: {}, problems: [] };
    if (rule) { const out = rule(method, path, body); if (out !== undefined) return out; }
    if (method === 'PUT' && path === '/api/settings') { liveSeries = structuredClone(body.series); return { ok: true }; }
    let m;
    if (method === 'GET' && path === '/api/secrets') return Object.keys(SECRET_DEFS).map(rowOf);
    if (method === 'PUT' && (m = path.match(/^\/api\/secrets\/(\w+)$/))) { store.set(m[1], '2026-12-22T10:00:00Z'); return rowOf(m[1]); }
    if (method === 'DELETE' && (m = path.match(/^\/api\/secrets\/(\w+)$/))) { store.delete(m[1]); return { removed: m[1] }; }
    if (method === 'GET' && path === '/api/accounts') return structuredClone(accounts);
    if (method === 'GET' && path === '/api/settings/facebook-switch') return { on: true, offSince: null, unreadable: false, skipped: { count: 0, posts: [] }, willNotGoOut: { count: 0, posts: [] } };
    if (method === 'GET' && path === '/api/phone') return { host: 'pc.example.test', url: 'https://pc.example.test', tailscale: { installed: true, running: true, httpsReady: true, name: 'x' }, serving: true, enabled: true, devices: [], pairing: null };
    if (method === 'GET' && path === '/api/telegram') return { tokenConfigured: true, botUsername: 'my_bot', paired: false, chatHint: null, pairing: null, lastError: null, polling: true };
    if (method === 'POST' && path === '/api/accounts/youtube/disconnect') { if (holdDisconnect) await holdDisconnect; accounts.youtube = { ...accounts.youtube, status: 'disconnected', account_name: null }; return { ok: true }; }
    throw new Error('unexpected call');
  };
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  let html = '';
  const view = {
    get innerHTML() { return html; },
    set innerHTML(v) { html = v; boxA = domA.makeBox(); boxK = domK.makeBox(); boxS = domS.makeBox(); }, // the page was written again: the slots are new, empty elements
    ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    removeAttribute() {}, setAttribute() {}, contains: () => false,
    querySelector: (sel) => (sel === '[data-slot="accounts"]' ? boxA : sel === '[data-slot="keys"]' ? boxK : sel === '[data-slot="series"]' ? boxS : null),
    querySelectorAll: () => [],
  };
  const win = {
    reloads: 0, location: { hostname, hash: '#/settings', reload() { win.reloads += 1; } }, confirmAsked: [], confirmWith: false, unload: [], CustomEvent, dispatchEvent() {},
    confirm(t) { win.confirmAsked.push(t); return win.confirmWith; }, // the leave question: no, unless a test says yes
    addEventListener(type, fn) { if (type === 'beforeunload') win.unload.push(fn); }, removeEventListener() {}, open: () => null,
  };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  const fire = (type, ev) => { for (const fn of handlers.get(type) ?? []) fn(ev); };
  const press = (n) => { n.focus(); fire('click', { target: n }); };
  const goTo = (id) => fire('click', { target: { closest: (sel) => (sel === '[data-go]' ? { dataset: { go: id } } : null) } });
  const kinds = (method) => calls.filter(([m]) => m === method);
  const sec = (method) => calls.filter(([m, p]) => m === method && p.startsWith('/api/secrets'));
  return {
    domA, domK, domS, doc, calls, view, win, stop, counts, press, fire, goTo, store, leave, boxK: () => boxK,
    field: (name) => domK.byFid(`key-in:${name}`),
    writes: () => calls.filter(([m]) => m !== 'GET'), puts: () => kinds('PUT'), secretReads: () => sec('GET'), secretWrites: () => calls.filter(([m, p]) => m !== 'GET' && p.startsWith('/api/secrets')),
  };
}

test('#/settings/accounts reads the keys once next to the accounts, draws a password field for each of the 24 slots, and changes nothing', async () => {
  const r = rig();
  await flush();
  assert.equal(r.secretReads().length, 1);
  assert.deepEqual(r.writes(), []);
  assert.match(r.view.innerHTML, /<div class="keys-slot" data-slot="keys"><\/div>/);
  assert.equal(r.domK.nodes().filter((n) => n.dataset.accInput === 'key').length, 23); // the old GitHub Models token has no field
  assert.match(r.domK.region('row-openai_api_key').html, new RegExp(K.state.saved));
  assert.match(r.domA.html(), /My Channel/, 'the accounts part is drawn too');
  r.stop();
});

test('another group does not read the keys; opening Accounts reads them, and so does every later visit; leaving the group reads nothing', async () => {
  const r = rig({ route: { rest: ['rules'], params: {} } });
  await flush();
  assert.equal(r.secretReads().length, 0, 'nothing about the keys is asked for a page that does not show them');
  r.goTo('accounts');
  await flush();
  assert.equal(r.secretReads().length, 1);
  r.goTo('rules');
  await flush();
  assert.equal(r.secretReads().length, 1, 'moving away reads nothing');
  r.goTo('accounts');
  await flush();
  assert.equal(r.secretReads().length, 2, 'the group is read again each time it is opened');
  assert.deepEqual(r.writes(), []);
  r.stop();
});

test('a key press goes through its own request: never through the Save bar, never the page\'s own confirm box; the field is emptied first', async () => {
  const r = rig();
  await flush();
  r.field('gemini_api_key').value = FAKE;
  r.press(r.domK.byFid('key-save:gemini_api_key'));
  await flush();
  r.field('openai_api_key').value = FAKE2;
  r.press(r.domK.byFid('key-replace:openai_api_key'));
  r.press(r.domK.byAct('confirm'));
  await flush();
  r.press(r.domK.byFid('key-remove:gemini_api_key'));
  r.press(r.domK.byAct('confirm'));
  await flush();
  assert.deepEqual(r.secretWrites().map(([m, p, b]) => [m, p, b]), [['PUT', '/api/secrets/gemini_api_key', { value: FAKE }], ['PUT', '/api/secrets/openai_api_key', { value: FAKE2 }], ['DELETE', '/api/secrets/gemini_api_key', undefined]]);
  assert.deepEqual(r.puts().filter(([, p]) => p === '/api/settings'), [], 'the Save bar is never involved');
  assert.deepEqual(r.win.confirmAsked, [], 'the confirm is in the group, with Cancel first');
  assert.equal(r.field('gemini_api_key').value + r.field('openai_api_key').value, '');
  assert.ok(!r.domK.html().includes(FAKE) && !r.domK.html().includes(FAKE2) && !r.view.innerHTML.includes(FAKE));
  r.stop();
});

test('a deep link to a key only focuses its field: nothing is sent, and an odd name or a sign-in token opens the group and does nothing more', async () => {
  const r = rig({ route: { rest: ['accounts'], params: { field: 'openai_api_key' } } });
  await flush();
  assert.deepEqual(r.writes(), []);
  assert.equal(r.doc.activeElement, r.field('openai_api_key'));
  assert.equal(r.doc.activeElement.scrolled, 1);
  r.stop();
  for (const odd of ['__proto__', 'constructor', 'youtube_tokens', 'nope', '../x']) {
    const o = rig({ route: { rest: ['accounts'], params: { field: odd } } });
    await flush();
    assert.deepEqual(o.writes(), [], odd);
    assert.equal(o.secretReads().length, 1, odd);
    assert.equal(o.doc.activeElement, o.doc.body, odd);
    o.stop();
  }
});

test('on a phone address: the list is read (the app allows it), every slot says saved or not set in words, and no field or button is drawn', async () => {
  const r = rig({ hostname: '192.168.0.9' });
  await flush();
  assert.equal(r.secretReads().length, 1);
  assert.equal(r.domK.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0);
  assert.doesNotMatch(r.boxK().html, /<input/);
  assert.match(r.domK.region('row-openai_api_key').html, new RegExp(K.state.saved));
  assert.deepEqual(r.writes(), []);
  r.stop();
});

test('the app says "laptop only" to a page that thought it was on the laptop: the real list is read and both parts limit themselves to a phone\'s rights', async () => {
  const r = rig({ rule: (method, path) => { if (method === 'PUT' && path === '/api/secrets/gemini_api_key') throw refusal('laptop_only', 403); return undefined; } });
  await flush();
  r.field('gemini_api_key').value = FAKE;
  r.press(r.domK.byFid('key-save:gemini_api_key'));
  await flush();
  assert.equal(r.secretWrites().length, 1);
  assert.equal(r.domK.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0, 'no key control is left');
  assert.equal(r.domA.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0, 'and no accounts control either');
  assert.ok(r.view.innerHTML.includes('Change this at the laptop'), 'the whole page is read-only now');
  assert.ok(!r.boxK().html.includes(FAKE));
  r.stop();
});

test('moving to another group asks first, then empties every typed key and closes a confirm; the typed text was never sent', async () => {
  const r = rig();
  await flush();
  r.field('gemini_api_key').value = FAKE;
  r.field('openai_api_key').value = FAKE2;
  r.press(r.domK.byFid('key-replace:openai_api_key'));
  assert.match(r.domK.region('row-openai_api_key').html, /alertdialog/);
  const gemini = r.field('gemini_api_key');
  r.goTo('rules');
  await flush();
  assert.deepEqual([gemini.value, r.win.confirmAsked.length], [FAKE, 1], 'no: nothing is lost');
  r.win.confirmWith = true;
  r.goTo('rules');
  await flush();
  assert.equal(gemini.value, '');
  assert.equal(r.field('openai_api_key').value, '');
  assert.doesNotMatch(r.domK.html(), /alertdialog/);
  assert.deepEqual(r.writes(), []);
  assert.ok(!JSON.stringify(r.calls).includes(FAKE));
  r.stop();
});

test('the keys and the accounts never have a request running at the same time, in either order', async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const rule = (method, path) => (method === 'PUT' && path === '/api/secrets/gemini_api_key' ? held.then(() => undefined) : undefined);
  const a = rig({ rule });
  await flush();
  a.field('gemini_api_key').value = FAKE;
  a.press(a.domK.byFid('key-save:gemini_api_key'));
  await tick();
  a.press(a.domA.byFid('disconnect:youtube'));
  assert.equal(a.domA.byAct('confirm'), null, 'the question is not even asked while a key is being saved');
  await tick();
  assert.deepEqual(a.calls.filter(([m, p]) => m === 'POST' && p.includes('/disconnect')), [], 'no disconnect while a key is being saved');
  release();
  await flush();
  a.stop();
  let releaseB;
  const heldB = new Promise((res) => { releaseB = res; });
  const b = rig({ holdDisconnect: heldB });
  await flush();
  b.press(b.domA.byFid('disconnect:youtube'));
  b.press(b.domA.byAct('confirm'));
  await tick();
  b.field('gemini_api_key').value = FAKE;
  b.press(b.domK.byFid('key-save:gemini_api_key'));
  await tick();
  assert.deepEqual(b.secretWrites(), [], 'no key is saved while an account is being changed');
  assert.equal(b.field('gemini_api_key').value, FAKE, 'and the typed text is left where it is');
  releaseB();
  await flush();
  b.stop();
});

test('while the Series list is saving, a key save and an account change wait and send nothing; afterwards they work', { timeout: 10000 }, async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const a = rig({ withSeries: true, rule: (method, path, body) => (method === 'PUT' && path === '/api/settings' && body.series ? held.then(() => undefined) : undefined) });
  await flush();
  const name = a.domS.field(0, 'name', [{ uid: 's1' }]);
  name.value = 'Another name';
  a.fire('input', { target: name });
  a.press(a.domS.byFid('save'));
  await tick();
  assert.equal(a.puts().length, 1, 'the series list is saving');
  a.field('gemini_api_key').value = FAKE;
  a.press(a.domK.byFid('key-save:gemini_api_key'));
  a.press(a.domA.byFid('disconnect:youtube'));
  await tick();
  assert.deepEqual(a.secretWrites(), [], 'no key is saved while the series list is saving');
  assert.equal(a.domA.byAct('confirm'), null, 'no account question is asked while the series list is saving');
  assert.equal(a.field('gemini_api_key').value, FAKE, 'and the typed key is left where it is');
  release();
  await flush();
  a.press(a.domK.byFid('key-save:gemini_api_key'));
  await flush();
  assert.equal(a.secretWrites().length, 1, 'afterwards the key is saved');
  a.stop();
});

const FAKE_TOKEN = 'fake-token-not-real';

test('item 5: leaving with a typed key asks first (the page\'s own question); empty fields leave without one; staying keeps the text; leaving empties the fields', { timeout: 10000 }, async () => {
  const r = rig();
  await flush();
  const guard = () => r.leave.get()({ from: '#/settings/accounts', to: '#/results' });
  assert.equal(guard(), true, 'nothing typed: no question');
  assert.deepEqual(r.win.confirmAsked, []);
  r.field('gemini_api_key').value = FAKE;
  assert.equal(await guard(), false, 'he chooses to stay');
  assert.deepEqual(r.win.confirmAsked, [W.leave], 'the existing wording');
  assert.equal(r.field('gemini_api_key').value, FAKE, 'after "stay" the text is still there');
  r.win.confirmWith = true;
  assert.equal(await guard(), true, 'he chooses to leave');
  assert.equal(r.field('gemini_api_key').value, '', 'after "leave" the field is empty');
  assert.equal(guard(), true, 'and nothing asks twice');
  assert.equal(r.win.location.hash, '#/settings', 'the text is not put in the address');
  assert.ok(!JSON.stringify([r.calls, r.win.confirmAsked]).includes(FAKE), 'and it is in no request and no question');
  r.stop();
});

test('item 5: a pasted token counts the same way, and a closing tab is held while a key or token is typed', { timeout: 10000 }, async () => {
  const r = rig();
  await flush();
  const guard = () => r.leave.get()({ from: '#/settings/accounts', to: '#/results' });
  r.press(r.domA.byFid('token-open:instagram'));
  const field = r.domA.byFid('token-in:instagram');
  assert.ok(field, 'the token form is open');
  assert.equal(guard(), true, 'an empty token field is nothing to lose');
  field.value = FAKE_TOKEN;
  assert.equal(await guard(), false, 'a typed token is asked about');
  assert.equal(field.value, FAKE_TOKEN);
  const hold = (typedNow) => { let held = false; r.win.unload.forEach((fn) => fn({ preventDefault() { held = true; }, returnValue: undefined })); assert.equal(held, typedNow); };
  hold(true);
  r.win.confirmWith = true;
  assert.equal(await guard(), true);
  assert.equal(field.value, '', 'leaving empties the token field too');
  hold(false);
  r.field('gemini_api_key').value = FAKE;
  hold(true);
  r.stop();
});

test('item 8: a question in the accounts and a question in the keys can be open together and no id is used twice', { timeout: 10000 }, async () => {
  const r = rig();
  await flush();
  r.press(r.domA.byFid('disconnect:youtube'));
  r.field('openai_api_key').value = FAKE2;
  r.press(r.domK.byFid('key-replace:openai_api_key'));
  assert.match(r.domA.html(), /alertdialog/);
  assert.match(r.domK.html(), /alertdialog/);
  const ids = [...[r.domA.html(), r.boxK().html, r.domK.html()].join('\n').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []);
  assert.deepEqual(r.writes(), [], 'two questions, nothing sent');
  r.stop();
});

test('leaving removes every listener the group added; a late answer draws nothing', async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const r = rig({ rule: (method, path) => (method === 'GET' && path === '/api/secrets' ? held.then(() => undefined) : undefined) });
  await tick();
  await tick();
  r.stop();
  assert.equal(r.counts.added, r.counts.removed, 'every listener of the page, the keys included, was removed');
  const before = r.domK.html();
  const writes = r.domK.region('row-openai_api_key')?.writes ?? 0;
  release();
  await flush();
  assert.equal(r.domK.html(), before, 'nothing was drawn after leaving');
  assert.equal(r.domK.region('row-openai_api_key')?.writes ?? 0, writes);
});
