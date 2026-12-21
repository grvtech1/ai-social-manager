// App v5 (UI3 Settings slice C1, keys): the keys part in the page, run on small stand-in elements (no browser, no network, no real key, no real account).
// What this proves: the frame (a password field for each slot) is written once and each region is filled on its own, so a key that is being typed is
// never wiped by another repaint; the field is EMPTY before the request is made and the pasted key is nowhere in the page afterwards; Replace keeps the
// text in the field until it is confirmed; one request for a double press; a confirm opens on Cancel and Esc/Cancel return focus to the opener; a deep
// link only moves focus; a phone draws no field and no button; a page that was left draws nothing.
// What it cannot prove: real focus, real layout, a real password manager, a real screen reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountKeys } from '../public/v5/features/settings/keys.page.js';
import { keys as K } from '../public/v5/strings/en.keys.js';
import { SECRET_DEFS } from '../src/core/secrets.js';
import { accountsDom } from './v5-accounts-dom-rig.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 14; i += 1) await tick(); };

const FAKE = 'fake-key-not-real';
const FAKE2 = 'fake-key-two-not-real';
const RAW = 'RAW-WORDS-OF-THE-APP-SENTINEL';
const refusal = (code, status = 403) => Object.assign(new Error(`${RAW} ${FAKE}`), { code, status });

function fakeSecrets({ saved = [], hold = null, rules = {} } = {}) {
  const store = new Map(saved.map((name) => [name, '2026-11-08T10:00:00Z']));
  const calls = [];
  const hooks = { onWrite: null };
  const rowOf = (name) => ({ name, label: RAW, group: 'AI', hint: RAW, internal: Boolean(SECRET_DEFS[name].internal), configured: store.has(name), updatedAt: store.get(name) ?? null, scheme: store.has(name) ? 'dpapi-currentuser' : null });
  const request = async (method, path, body) => {
    calls.push([method, path, body === undefined ? undefined : structuredClone(body)]);
    const rule = rules[`${method} ${path}`];
    if (method !== 'GET') { hooks.onWrite?.(method, path, body); if (hold) await hold; }
    if (rule?.throw) throw rule.throw;
    let m;
    if (method === 'GET' && path === '/api/secrets') return Object.keys(SECRET_DEFS).map(rowOf);
    if (method === 'PUT' && (m = path.match(/^\/api\/secrets\/(\w+)$/))) { store.set(m[1], '2026-12-22T10:00:00Z'); return rowOf(m[1]); }
    if (method === 'DELETE' && (m = path.match(/^\/api\/secrets\/(\w+)$/))) { store.delete(m[1]); return { removed: m[1] }; }
    throw refusal('not_found', 404);
  };
  return { request, calls, store, hooks, writes: () => calls.filter(([m]) => m !== 'GET'), reads: () => calls.filter(([m]) => m === 'GET').map(([, p]) => p) };
}

/** The page: a slot of rows and regions (made by the shared stand-in elements), a document with focus, the view's listeners. */
function rig({ phone = false, app = fakeSecrets(), withSlot = true } = {}) {
  const doc = { activeElement: null, body: { name: 'body' } };
  doc.activeElement = doc.body;
  const dom = accountsDom(doc);
  let box = dom.makeBox();
  const handlers = { click: [], keydown: [] };
  const view = { querySelector: (sel) => (sel === '[data-slot="keys"]' && withSlot ? box : null) };
  const state = { alive: true, phone, phoneSeen: 0, reloads: 0, blocked: false };
  const page = mountKeys({
    view, doc, request: app.request, isAlive: () => state.alive, listen: (type, fn) => handlers[type].push(fn),
    phone: () => state.phone, onPhone: () => { state.phone = true; state.phoneSeen += 1; }, blocked: () => state.blocked, reload: () => { state.reloads += 1; }, timeZone: 'UTC',
  });
  return {
    app, doc, page, state, byFid: dom.byFid, byAct: dom.byAct, nodes: dom.nodes, region: dom.region, html: dom.html,
    box: () => box,
    newSlot() { box = dom.makeBox(); return box; },
    field: (name) => dom.byFid(`key-in:${name}`),
    fire: (el) => { for (const fn of handlers.click) fn({ target: el }); },
    click(el) { el.focus(); for (const fn of handlers.click) fn({ target: el }); },
    key(key, target = doc.activeElement) { const ev = { key, target, prevented: false, preventDefault() { this.prevented = true; } }; for (const fn of handlers.keydown) fn(ev); return ev; },
  };
}
const opened = async (over = {}) => { const r = rig(over); r.page.show(); await flush(); return r; };
const press = (r, fid) => { r.click(r.byFid(fid)); };

test('show() draws the frame once, reads the list once, and changes nothing; every slot has a password field', async () => {
  const r = await opened({ app: fakeSecrets({ saved: ['openai_api_key'] }) });
  assert.deepEqual(r.app.reads(), ['/api/secrets']);
  assert.deepEqual(r.app.writes(), []);
  assert.equal(r.box().frames, 1, 'the frame is written once');
  assert.equal(r.nodes().filter((n) => n.dataset.accInput === 'key').length, 24);
  assert.match(r.region('row-openai_api_key').html, new RegExp(K.state.saved));
  assert.match(r.region('row-anthropic_api_key').html, new RegExp(K.state.missing));
  assert.match(r.region('signins').html, new RegExp(K.signIns.title));
});

test('with no keys slot on the page (another group is open) nothing is requested', async () => {
  const r = await opened({ withSlot: false });
  assert.deepEqual(r.app.calls, []);
});

test('a phone page reads the list and draws no field and no button; its frame has no input at all', async () => {
  const r = await opened({ phone: true, app: fakeSecrets({ saved: ['openai_api_key'] }) });
  assert.deepEqual(r.app.reads(), ['/api/secrets']);
  assert.equal(r.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0);
  assert.doesNotMatch(r.box().html, /<input|<button/);
  assert.deepEqual(r.app.writes(), []);
  assert.match(r.region('row-openai_api_key').html, new RegExp(K.state.saved));
});

test('a first save: the field is EMPTY when the request is made, one request for a double press, and the key is nowhere in the page afterwards', async () => {
  const app = fakeSecrets();
  const r = await opened({ app });
  const field = r.field('gemini_api_key');
  assert.match(field.tag, /type="password"/);
  field.value = FAKE;
  const seen = [];
  app.hooks.onWrite = () => seen.push(field.value);
  const save = r.byFid('key-save:gemini_api_key');
  r.click(save);
  r.fire(save); // a second press that reaches the same button before the page has drawn again
  await flush();
  assert.deepEqual(app.writes(), [['PUT', '/api/secrets/gemini_api_key', { value: FAKE }]]);
  assert.deepEqual(seen, ['']);
  assert.equal(field.value, '');
  assert.ok(!r.html().includes(FAKE) && !r.box().html.includes(FAKE), 'the key is not in the page');
  assert.match(r.region('row-gemini_api_key').html, new RegExp(K.state.saved));
  assert.ok(r.byFid('key-replace:gemini_api_key') && !r.byFid('key-save:gemini_api_key'), 'now it offers Replace');
  assert.equal(app.reads().length, 2, 'the list was read again');
  assert.equal(r.doc.activeElement, r.field('gemini_api_key'), 'focus goes to the slot\'s own field (the pressed Save button is gone); the saved state is announced beside it');
});

test('a key the app does not accept is told by its code, the field stays empty and focus goes back to it for another try', async () => {
  const app = fakeSecrets({ rules: { 'PUT /api/secrets/groq_api_key': { throw: refusal('invalid', 400) } } });
  const r = await opened({ app });
  r.field('groq_api_key').value = FAKE;
  r.click(r.byFid('key-save:groq_api_key'));
  await flush();
  assert.equal(r.field('groq_api_key').value, '');
  assert.ok(r.html().includes(K.errors.rejected));
  assert.ok(!r.html().includes(RAW) && !r.html().includes(FAKE));
  assert.equal(r.doc.activeElement, r.field('groq_api_key'));
  assert.match(r.region('row-groq_api_key').html, new RegExp(K.state.missing));
});

test('Save with nothing pasted says so and sends nothing; a press that cannot send leaves the typed text where it is', async () => {
  const app = fakeSecrets();
  const r = await opened({ app });
  r.click(r.byFid('key-save:gemini_api_key'));
  assert.ok(r.html().includes(K.errors.keyEmpty));
  assert.deepEqual(app.writes(), []);
  r.field('gemini_api_key').value = FAKE;
  r.state.blocked = true; // another part of the page has a request running
  r.click(r.byFid('key-save:gemini_api_key'));
  await flush();
  assert.equal(r.field('gemini_api_key').value, FAKE, 'untouched: nothing was sent');
  assert.deepEqual(app.writes(), []);
});

test('Enter in a field does what the slot\'s own button does: Save for a slot that is not set, Replace (a confirm) for one that is; Enter elsewhere does nothing', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const r = await opened({ app });
  r.field('gemini_api_key').value = FAKE;
  const ev = r.key('Enter', r.field('gemini_api_key'));
  await flush();
  assert.equal(ev.prevented, true);
  assert.deepEqual(app.writes(), [['PUT', '/api/secrets/gemini_api_key', { value: FAKE }]]);
  r.field('openai_api_key').value = FAKE2;
  r.key('Enter', r.field('openai_api_key'));
  assert.match(r.region('row-openai_api_key').html, /role="alertdialog"/);
  assert.equal(app.writes().length, 1, 'a replace asks first');
  assert.equal(r.field('openai_api_key').value, FAKE2, 'the text waits in the field');
  assert.equal(r.key('Enter', r.byAct('cancel')).prevented, false);
});

test('Replace opens a confirm with focus on Cancel, the text stays in the field, and nothing is sent; Cancel and Esc put focus back on Replace', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const r = await opened({ app });
  r.field('openai_api_key').value = FAKE;
  press(r, 'key-replace:openai_api_key');
  assert.match(r.region('row-openai_api_key').html, /role="alertdialog"/);
  assert.equal(r.doc.activeElement, r.byAct('cancel'), 'focus starts on Cancel');
  assert.equal(r.field('openai_api_key').value, FAKE, 'the text is still in the field until the person confirms');
  assert.deepEqual(app.writes(), []);
  const ev = r.key('Escape');
  assert.equal(ev.prevented, true);
  assert.doesNotMatch(r.region('row-openai_api_key').html, /alertdialog/);
  assert.equal(r.doc.activeElement, r.byFid('key-replace:openai_api_key'));
  press(r, 'key-replace:openai_api_key');
  r.click(r.byAct('cancel'));
  assert.equal(r.doc.activeElement, r.byFid('key-replace:openai_api_key'));
  assert.equal(r.field('openai_api_key').value, FAKE);
  assert.deepEqual(app.writes(), []);
  assert.equal(r.key('Escape').prevented, false, 'with no confirm open Esc does nothing');
});

test('Confirm empties the field BEFORE the request, sends one request even when pressed twice, and the key is nowhere in the page', async () => {
  let release;
  const app = fakeSecrets({ saved: ['openai_api_key'], hold: new Promise((res) => { release = res; }) });
  const r = await opened({ app });
  const field = r.field('openai_api_key');
  field.value = FAKE;
  press(r, 'key-replace:openai_api_key');
  const seen = [];
  app.hooks.onWrite = () => seen.push(field.value);
  const confirm = r.byAct('confirm');
  r.click(confirm);
  r.fire(confirm);
  await flush();
  assert.equal(app.writes().length, 1);
  assert.deepEqual(seen, ['']);
  assert.match(r.byFid('key-replace:openai_api_key').tag, /aria-busy="true"/);
  release();
  await flush();
  assert.deepEqual(app.writes(), [['PUT', '/api/secrets/openai_api_key', { value: FAKE }]]);
  assert.equal(field.value, '');
  assert.ok(!r.html().includes(FAKE));
  assert.equal(r.doc.activeElement, r.byFid('key-replace:openai_api_key'), 'focus is back on the button that opened the confirm');
});

test('Replace with nothing pasted asks nothing, says why and puts focus on the field', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const r = await opened({ app });
  press(r, 'key-replace:openai_api_key');
  assert.doesNotMatch(r.region('row-openai_api_key').html, /alertdialog/);
  assert.ok(r.html().includes(K.errors.keyEmpty));
  assert.equal(r.doc.activeElement, r.field('openai_api_key'));
  assert.deepEqual(app.writes(), []);
});

test('Remove opens a confirm on Cancel; Confirm sends one DELETE and the row goes back to Save; the typed text of other slots is not touched', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const r = await opened({ app });
  r.field('gemini_api_key').value = 'being-typed-elsewhere';
  press(r, 'key-remove:openai_api_key');
  assert.equal(r.doc.activeElement, r.byAct('cancel'));
  assert.deepEqual(app.writes(), []);
  const confirm = r.byAct('confirm');
  r.click(confirm);
  r.fire(confirm);
  await flush();
  assert.deepEqual(app.writes(), [['DELETE', '/api/secrets/openai_api_key', undefined]]);
  assert.ok(r.byFid('key-save:openai_api_key'));
  assert.equal(r.field('gemini_api_key').value, 'being-typed-elsewhere');
  assert.ok(r.html().includes('The key for ChatGPT (OpenAI) key is removed.'));
});

test('what is typed in one slot is not wiped when another slot is saved or the list is drawn again', async () => {
  const app = fakeSecrets();
  const r = await opened({ app });
  const other = r.field('pexels_api_key');
  other.value = 'being-typed';
  r.field('gemini_api_key').value = FAKE;
  r.click(r.byFid('key-save:gemini_api_key'));
  await flush();
  assert.equal(r.field('pexels_api_key'), other, 'the very same field');
  assert.equal(other.value, 'being-typed');
  r.click(r.byAct('refresh'));
  await flush();
  assert.equal(r.field('pexels_api_key'), other);
  assert.equal(other.value, 'being-typed');
});

test('a deep link to a key only scrolls and focuses its field: nothing is sent, an odd name or a sign-in token does nothing', async () => {
  const app = fakeSecrets();
  const r = rig({ app });
  r.page.show('openai_api_key');
  await flush();
  assert.deepEqual(app.writes(), []);
  assert.equal(app.reads().length, 1, 'only the read of showing the group');
  assert.equal(r.doc.activeElement, r.field('openai_api_key'));
  assert.equal(r.doc.activeElement.scrolled, 1);
  const before = r.doc.activeElement;
  for (const odd of ['__proto__', 'constructor', 'youtube_tokens', 'nope', '', null, undefined]) assert.equal(r.page.reveal(odd), false, String(odd));
  assert.equal(r.doc.activeElement, before);
});

test('wipe() empties every typed key and closes a confirm; nothing was sent', async () => {
  const app = fakeSecrets({ saved: ['openai_api_key'] });
  const r = await opened({ app });
  r.field('gemini_api_key').value = FAKE;
  r.field('openai_api_key').value = FAKE2;
  press(r, 'key-replace:openai_api_key');
  r.page.wipe();
  assert.equal(r.field('gemini_api_key').value, '');
  assert.equal(r.field('openai_api_key').value, '');
  assert.doesNotMatch(r.html(), /alertdialog/);
  assert.deepEqual(app.writes(), []);
});

test('Try again only reads; Reload page reloads and sends nothing', async () => {
  const stale = fakeSecrets({ rules: { 'GET /api/secrets': { throw: refusal('csrf', 403) } } });
  const s = await opened({ app: stale });
  assert.ok(s.byAct('reload') && !s.byAct('retry'));
  s.click(s.byAct('reload'));
  assert.equal(s.state.reloads, 1);
  assert.deepEqual(stale.writes(), []);
  const offline = fakeSecrets({ rules: { 'GET /api/secrets': { throw: refusal('offline', 0) } } });
  const o = await opened({ app: offline });
  assert.ok(o.byAct('retry'));
  o.click(o.byAct('retry'));
  await flush();
  assert.deepEqual(offline.writes(), []);
  assert.equal(offline.reads().length, 2);
});

test('when the page turns into a phone\'s the frame is written again with no field; when the page is written again (a new slot) it is drawn again', async () => {
  const r = await opened({ app: fakeSecrets({ saved: ['openai_api_key'] }) });
  assert.equal(r.nodes().filter((n) => n.dataset.accInput === 'key').length, 24);
  r.field('openai_api_key').value = FAKE;
  r.state.phone = true;
  r.page.redraw();
  assert.equal(r.box().frames, 2);
  assert.equal(r.nodes().filter((n) => n.dataset.acc || n.dataset.accInput).length, 0);
  r.state.phone = false;
  r.newSlot();
  r.page.redraw();
  assert.equal(r.box().frames, 1);
  assert.equal(r.nodes().filter((n) => n.dataset.accInput === 'key').length, 24);
  assert.equal(r.field('openai_api_key').value, '', 'a field that is drawn again is empty');
  const frames = r.box().frames;
  r.page.redraw();
  assert.equal(r.box().frames, frames, 'a second redraw writes no new frame');
});

test('item 2: while the list could not be read Enter in a typed field sends nothing, keeps the text, and no question waits to appear after Refresh', { timeout: 10000 }, async () => {
  const rules = { 'GET /api/secrets': { throw: refusal('offline', 0) } };
  const app = fakeSecrets({ saved: ['openai_api_key'], rules });
  const r = await opened({ app });
  assert.match(r.region('keys-top').html, new RegExp(K.readFailed));
  for (const name of ['openai_api_key', 'gemini_api_key']) {
    r.field(name).value = FAKE;
    r.key('Enter', r.field(name));
    await flush();
    assert.equal(r.field(name).value, FAKE, `${name}: the typed text stays where it is (it was not sent, so it is not taken)`);
  }
  assert.deepEqual(app.writes(), []);
  assert.doesNotMatch(r.html(), /alertdialog/, 'no question, visible or not');
  delete rules['GET /api/secrets'];
  r.click(r.byAct('retry'));
  await flush();
  assert.match(r.region('row-openai_api_key').html, new RegExp(K.state.saved));
  assert.doesNotMatch(r.html(), /alertdialog/, 'and none appears after the list is read again');
  assert.equal(r.field('gemini_api_key').value, FAKE, 'the text typed meanwhile is still there');
  assert.deepEqual(app.writes(), []);
});

test('item 5: typed() is true only while a key is typed in some field; wipe() makes it false; it answers yes or no, never the text', { timeout: 10000 }, async () => {
  const r = await opened();
  assert.equal(r.page.typed(), false);
  r.field('gemini_api_key').value = FAKE;
  assert.equal(r.page.typed(), true);
  assert.equal(typeof r.page.typed(), 'boolean');
  r.page.wipe();
  assert.equal(r.page.typed(), false);
  r.field('kaggle_api_token_3').value = FAKE2;
  assert.equal(r.page.typed(), true, 'any of the 24 fields counts');
  r.page.destroy();
  assert.equal(r.page.typed(), false);
});

test('a page that was left draws nothing and answers no press; destroy empties a typed key', async () => {
  const app = fakeSecrets();
  const r = await opened({ app });
  r.field('gemini_api_key').value = FAKE;
  const save = r.byFid('key-save:gemini_api_key');
  r.state.alive = false;
  r.fire(save);
  await flush();
  assert.deepEqual(app.writes(), []);
  assert.equal(r.field('gemini_api_key').value, FAKE, 'not sent while dead, and the dead page does not read it');
  r.page.destroy();
  assert.equal(r.field('gemini_api_key').value, '', 'destroy empties the field');
  const writes = r.region('row-gemini_api_key').writes;
  r.page.redraw();
  assert.equal(r.region('row-gemini_api_key').writes, writes);
});
