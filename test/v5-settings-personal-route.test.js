// App v5 (UI3 Settings slice C2, personalization): the group inside the Settings screen (settings.route.js -> settings.page.js) on stand-in elements. What this
// proves: the group is in the menu after Accounts; opening it reads (GET only), no other group does; a press never goes through the Save bar; an upload reaches the
// app as ONE raw request with the plain name and the consent flag, through the page's own request function; a phone address draws no field and sends nothing; "laptop
// only" from the app limits the page; moving to another group empties a chosen file and typed words, unticks consent and closes a question; a deep link only moves
// the eye; the Save bar and a change never write at the same time; leaving asks first when a file or words wait; a late answer draws nothing; the server's own
// phone rule is read from src/web/phone.js for every write this group can make.
// What it cannot prove: real layout, real focus, a real file box, a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { phoneBlocked } from '../src/web/phone.js';
import { plainRequests } from '../public/v5/features/settings/settings.api.js';
import { personalDom, fakeFile } from './v5-personal-dom-rig.mjs';
import { fakeApp, WAV, PNG, refusal } from './v5-personal-fake-app.mjs';

globalThis.document ??= { querySelector: () => null }; // the shared request code reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { personal: P } = await import('../public/v5/strings/en.personal.js');
const { settings: W } = await import('../public/v5/strings/en.settings.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 18; i += 1) await tick(); };
const OLD_CLIP = { id: 'ast_old', words: 'old words', consent: 1 };

function rig({ hostname = 'localhost', route = { rest: ['personal'], params: {} }, fake = fakeApp({ clip: OLD_CLIP, photoId: 'ast_pic9' }), settingsBody = null, holdPut = null } = {}) {
  const doc = { activeElement: null, body: { name: 'body' }, addEventListener() {}, removeEventListener() {} };
  doc.activeElement = doc.body;
  const dom = personalDom(doc);
  let box = dom.makeBox();
  const seen = []; // every call as the route's api stand-in received it: [method, path, argument count, opts]
  const saves = []; // the Save bar's own requests (one number field of another group is the stand-in edit)
  const api = async (...args) => {
    const [method, path, body, opts] = args;
    seen.push([method, path, args.length, opts]);
    if (method === 'PUT' && path === '/api/settings' && body?.ai) { saves.push(structuredClone(body)); if (holdPut) await holdPut; return { ai: { local: { threads: body.ai.local.threads } } }; }
    if (method === 'GET' && path === '/api/settings') return settingsBody ?? { settings: { ai: { local: { threads: 2 } }, production: { voice: { provider: 'kokoro', kokoroVoice: 'af_heart', kokoroSpeed: 1.1 } }, presenter: { photoAssetId: fake.app.photoId } }, brandMemory: { doList: ['Say hello'] }, problems: [] };
    if (opts?.raw) return fake.upload(method, path, body, opts);
    return fake.request(method, path, body);
  };
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  let html = '';
  // one number field of another group (a stand-in element), so an edit can be staged in the Save bar and saved
  const attrs = new Map();
  const edit = { value: '2', hidden: false, setAttribute: (k, v) => attrs.set(k, String(v)), getAttribute: (k) => attrs.get(k) ?? null, removeAttribute: (k) => attrs.delete(k), focus() { doc.activeElement = edit; } };
  const editErr = { textContent: '', hidden: true, id: 'e' };
  const editBox = {
    dataset: { path: 'ai.local.threads', kind: 'number' }, hidden: false,
    querySelector: (sel) => (sel === '.set-err' ? editErr : sel.startsWith('input:not') ? edit : null),
    querySelectorAll: () => [], closest: () => null,
  };
  edit.closest = (sel) => (sel === '.set-ctl' ? editBox : null);
  let barHtml = '';
  const say = { textContent: '' };
  const view = {
    get innerHTML() { return html; },
    set innerHTML(v) { html = v; box = dom.makeBox(); }, // the page was written again: the slot is a new, empty element
    ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    removeAttribute() {}, setAttribute() {}, contains: () => false,
    querySelector: (sel) => (sel === '[data-slot="personal"]' ? box : sel === '#set-bar' ? { set innerHTML(v) { barHtml = v; }, get innerHTML() { return barHtml; } } : sel === '#set-say' ? say : sel === '#set-status' ? (/id="set-status"/.test(barHtml) ? { focus() {} } : null) : null),
    querySelectorAll: (sel) => (sel === '.set-ctl, .set-ro' ? [editBox] : []),
  };
  const win = {
    reloads: 0, location: { hostname, hash: '#/settings', reload() { win.reloads += 1; } }, confirmAsked: [], confirmWith: false, unload: [], CustomEvent, dispatchEvent() {},
    confirm(t) { win.confirmAsked.push(t); return win.confirmWith; },
    addEventListener(type, fn) { if (type === 'beforeunload') win.unload.push(fn); }, removeEventListener() {}, open: () => null,
  };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api, leave: leave.set });
  const fire = (type, ev) => { for (const fn of handlers.get(type) ?? []) fn(ev); };
  const press = (n) => { n.focus(); fire('click', { target: n }); };
  const goTo = (id) => fire('click', { target: { closest: (sel) => (sel === '[data-go]' ? { dataset: { go: id } } : null) } });
  return {
    dom, doc, fake, seen, view, win, stop, counts, press, fire, goTo, leave, box: () => box, saves, say, edit,
    stage(value) { edit.value = value; fire('input', { target: edit, preventDefault() {} }); },
    ctrlS() { const ev = { key: 's', ctrlKey: true, prevented: false, preventDefault() { this.prevented = true; } }; fire('keydown', ev); return ev; },
    clickAct(name) { fire('click', { target: { closest: (sel) => (sel === '[data-act]' ? { dataset: { act: name } } : null) } }); },
    field: (fid) => dom.byFid(fid), writes: () => fake.writes(), reads: () => seen.filter(([m]) => m === 'GET').map(([, p]) => p),
    fill() { dom.byFid('ref-file').files = [fakeFile({ name: 'mine.wav', bytes: WAV })]; dom.byFid('ref-words').value = 'hello there'; dom.byFid('ref-consent').checked = true; },
  };
}

test('the group is in the menu right after the drawn reels and has its own panel, name, line and slot', async () => {
  const r = rig();
  await flush();
  const nav = [...r.view.innerHTML.matchAll(/<button[^>]*data-go="([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(nav.slice(nav.indexOf('reel-engine'), nav.indexOf('reel-engine') + 2), ['reel-engine', 'personal']);
  assert.match(r.view.innerHTML, /<button[^>]*data-go="personal"[^>]*><b>Your voice and photo<\/b>/);
  assert.match(r.view.innerHTML, /<h2 id="set-g-personal" tabindex="-1">Your voice and photo<\/h2>/);
  assert.ok(r.view.innerHTML.includes(W.about.personal));
  assert.match(r.view.innerHTML, /<div class="per-slot" data-slot="personal"><\/div>/);
  assert.equal(r.view.innerHTML.match(/data-slot="personal"/g).length, 1);
  r.stop();
});

test('#/settings/personal reads the clip, the photo and the facts once (GET only, ordinary 3-argument calls) and changes nothing; the memory is drawn from the saved memory', async () => {
  const r = await (async () => { const x = rig(); await flush(); return x; })();
  assert.deepEqual(r.reads(), ['/api/settings', '/api/settings/voice-ref', '/api/assets', '/api/settings', '/api/assets', '/api/voices/kokoro', '/api/presenter/animated/status']);
  assert.ok(r.seen.every(([m]) => m === 'GET'));
  assert.ok(r.seen.every(([, , n]) => n === 3), 'a request without options is called exactly as before');
  assert.deepEqual(r.writes(), []);
  assert.match(r.dom.region('ref-state').html, /data-consent="given"/);
  assert.match(r.dom.region('memory').html, /Say hello/);
  assert.equal(r.box().frames, 1);
  r.stop();
});

test('another group does not read the group; opening it reads, and so does every later visit; leaving the group reads nothing', async () => {
  const r = rig({ route: { rest: ['rules'], params: {} } });
  await flush();
  const mine = () => r.reads().filter((p) => p === '/api/settings/voice-ref').length;
  assert.equal(mine(), 0);
  r.goTo('personal');
  await flush();
  assert.equal(mine(), 1);
  r.goTo('rules');
  await flush();
  assert.equal(mine(), 1, 'moving away reads nothing');
  r.goTo('personal');
  await flush();
  assert.equal(mine(), 2);
  assert.deepEqual(r.writes(), []);
  r.stop();
});

test('a clip reaches the app as ONE raw request through the page\'s own request function, never through the Save bar; the file name and the words are handled as the model says', async () => {
  const r = rig();
  await flush();
  r.fill();
  r.press(r.field('save:ref'));
  await flush();
  assert.deepEqual(r.writes(), [], 'asked first');
  r.press(r.field('confirm:ref'));
  await flush();
  const up = r.seen.filter(([m]) => m === 'POST');
  assert.equal(up.length, 1);
  assert.equal(up[0][2], 4, 'the upload is the fourth-argument form');
  assert.deepEqual(up[0][3], { raw: true, headers: { 'Content-Type': 'audio/wav' } });
  assert.match(up[0][1], /^\/api\/settings\/voice-ref\?filename=voice-reference\.wav&voice_consent=1&transcript=hello\+there$/);
  assert.equal(r.seen.filter(([m, p]) => m === 'PUT' && p === '/api/settings').length, 0, 'the Save bar was not used');
  assert.ok(!JSON.stringify(r.fake.calls.map((c) => c.slice(0, 3))).includes('mine.wav'), 'the person\'s file name goes nowhere');
  assert.equal(r.field('ref-consent').checked, false);
  assert.match(r.dom.region('ref-act').html, new RegExp(P.said.refSaved));
  r.stop();
});

test('a phone address reads, draws no field and no button, and sends nothing, whatever is pressed', async () => {
  const r = rig({ hostname: '192.168.0.9' });
  await flush();
  assert.doesNotMatch(r.box().html, /<input|<textarea|<button/);
  assert.deepEqual(r.writes(), []);
  assert.ok(r.reads().includes('/api/settings/voice-ref'));
  assert.ok(!r.seen.some(([m]) => m !== 'GET'));
  assert.match(r.dom.region('top').html, new RegExp(P.phoneLine));
  r.stop();
});

test('"laptop only" from the app limits the page the same way: the group is drawn again without fields', async () => {
  const fake = fakeApp({ clip: OLD_CLIP, rules: { 'POST /api/settings/voice-ref': { throw: refusal('laptop_only', 403) } } });
  const r = rig({ fake });
  await flush();
  r.fill();
  r.press(r.field('save:ref'));
  await flush();
  r.press(r.field('confirm:ref'));
  await flush();
  assert.equal(r.writes().length, 1);
  assert.doesNotMatch(r.box().html, /<input|<textarea/, 'a phone\'s page: words only');
  r.stop();
});

test('moving to another group asks first, then empties the file and the words, unticks the consent box and closes a question', async () => {
  const r = rig();
  await flush();
  r.fill();
  r.press(r.field('save:ref'));
  await flush();
  assert.ok(r.field('confirm:ref'));
  const file = r.field('ref-file');
  r.goTo('rules');
  assert.deepEqual([file.files.length, r.win.confirmAsked.length], [1, 1], 'no: nothing is lost');
  r.win.confirmWith = true;
  r.goTo('rules');
  assert.equal(file.files.length, 0);
  assert.equal(r.field('ref-words').value, '');
  assert.equal(r.field('ref-consent').checked, false);
  assert.equal(r.field('confirm:ref'), null);
  assert.deepEqual(r.writes(), []);
  r.stop();
});

test('a deep link to a card only scrolls and focuses it: nothing is sent, asked or ticked; odd names open the group and nothing else', async () => {
  const r = rig({ route: { rest: ['personal'], params: { field: 'photo' } } });
  await flush();
  assert.equal(r.dom.card('per-photo').focused, 1);
  assert.deepEqual(r.writes(), []);
  assert.equal(r.field('photo-consent').checked, false);
  assert.equal(r.field('confirm:photo'), null);
  r.stop();
  for (const field of ['__proto__', 'confirm', 'photo-remove', 'ref-save', '../x', 'x'.repeat(3000)]) {
    const o = rig({ route: { rest: ['personal'], params: { field } } });
    await flush();
    assert.deepEqual(o.writes(), [], field.slice(0, 12));
    assert.equal(o.dom.card('per-photo').focused + o.dom.card('per-ref').focused + o.dom.card('per-sample').focused, 0);
    assert.match(o.view.innerHTML, /<section class="set-panel" id="set-p-personal"[^>]*>/);
    assert.doesNotMatch(o.view.innerHTML, /id="set-p-personal"[^>]*hidden/);
    o.stop();
  }
  const link = rig({ route: { rest: ['personal'], params: { field: 'memory.doList' } } });
  await flush();
  assert.doesNotMatch(link.view.innerHTML.match(/<section class="set-panel"[^>]*id="set-p-brand"[^>]*>/)[0], /\shidden/, 'a field of another group still opens its own group');
  link.stop();
});

test('a change in progress holds the Save bar (Ctrl+S says so and does nothing), and the Save bar running holds a change', async () => {
  let release;
  const hold = new Promise((res) => { release = res; });
  const r = rig({ fake: fakeApp({ clip: OLD_CLIP, hold }) });
  await flush();
  r.fill();
  r.press(r.field('save:ref'));
  await flush();
  r.press(r.field('confirm:ref'));
  await tick();
  r.stage('3');
  const ev = r.ctrlS();
  assert.equal(ev.prevented, true, 'the Save shortcut was held');
  assert.equal(r.say.textContent, P.errors.savingFirst, 'and it said why');
  r.say.textContent = '';
  r.clickAct('save');
  await flush();
  assert.equal(r.say.textContent, P.errors.savingFirst);
  r.say.textContent = '';
  r.clickAct('save-back');
  await flush();
  assert.equal(r.say.textContent, P.errors.savingFirst);
  assert.deepEqual(r.saves, [], 'no Save request was sent while the clip was on its way');
  assert.equal(r.writes().length, 1);
  release();
  await flush();
  r.ctrlS();
  await flush();
  assert.deepEqual(r.saves, [{ ai: { local: { threads: 3 } } }], 'afterwards the Save bar works');
  r.stop();
});

test('the other way: while the Save bar has a request running, a change sends nothing and says why; afterwards it works', async () => {
  let release;
  const holdPut = new Promise((res) => { release = res; });
  const r = rig({ holdPut });
  await flush();
  r.stage('4');
  r.ctrlS();
  await tick();
  assert.equal(r.saves.length, 1, 'the Save request is on its way');
  r.fill();
  r.press(r.field('save:ref'));
  await flush();
  assert.equal(r.writes().length, 0, 'no clip request was sent while the Save bar ran');
  assert.equal(r.field('confirm:ref'), null, 'and no question was opened');
  assert.ok(r.dom.html().includes(P.errors.waiting), 'the card says why');
  release();
  await flush();
  r.press(r.field('save:ref'));
  await flush();
  assert.ok(r.field('confirm:ref'), 'afterwards the question opens');
  r.stop();
});

test('leaving with a chosen file or typed words asks first (the page\'s own question); nothing waiting leaves without one; leaving empties the boxes', { timeout: 10000 }, async () => {
  const r = rig();
  await flush();
  const guard = () => r.leave.get()({ from: '#/settings/personal', to: '#/results' });
  assert.equal(guard(), true, 'nothing typed: no question');
  assert.deepEqual(r.win.confirmAsked, []);
  r.field('ref-words').value = 'half typed';
  assert.equal(await guard(), false, 'he chooses to stay');
  assert.deepEqual(r.win.confirmAsked, [W.leave], 'the existing wording');
  assert.equal(r.field('ref-words').value, 'half typed', 'after "stay" the words are still there');
  r.win.confirmWith = true;
  assert.equal(await guard(), true);
  assert.equal(r.field('ref-words').value, '', 'after "leave" the words are gone');
  r.field('photo-file').files = [fakeFile({ name: 'x.png', bytes: PNG })];
  r.win.confirmWith = false;
  assert.equal(await guard(), false, 'a chosen file counts too');
  r.stop();
});

test('leaving removes every listener the group added; a late answer draws nothing', async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const fake = fakeApp({ clip: OLD_CLIP, rules: {} });
  const real = fake.request;
  fake.request = async (m, p, b) => { if (m === 'GET' && p === '/api/settings/voice-ref') await held; return real(m, p, b); };
  const r = rig({ fake });
  await tick();
  await tick();
  r.stop();
  assert.equal(r.counts.added, r.counts.removed, 'every listener of the page, this group included, was removed');
  const writes = r.dom.region('ref-state')?.writes ?? 0;
  release();
  await flush();
  assert.equal(r.dom.region('ref-state')?.writes ?? 0, writes, 'nothing was drawn after leaving');
});

test('the server\'s own phone rule, read from src/web/phone.js, for every write this group can make: the settings and clip writes are laptop only; the page sends none from a phone anyway', () => {
  const writes = [
    ['POST', '/api/settings/voice-ref'], ['DELETE', '/api/settings/voice-ref'], ['PUT', '/api/settings'], // the clip and the photo setting
    ['POST', '/api/assets'], ['POST', '/api/voices/kokoro/preview'], // the picture and the sample
  ];
  const blocked = writes.map(([m, p]) => [m, p, phoneBlocked(m, p)]);
  assert.deepEqual(blocked.filter(([, , b]) => b).map(([m, p]) => `${m} ${p}`), ['POST /api/settings/voice-ref', 'DELETE /api/settings/voice-ref', 'PUT /api/settings']);
  assert.deepEqual(blocked.filter(([, , b]) => !b).map(([m, p]) => `${m} ${p}`), ['POST /api/assets', 'POST /api/voices/kokoro/preview'], 'the server does not block these two for a phone: the page itself never sends them from one');
  assert.equal(phoneBlocked('GET', '/api/settings/voice-ref'), false, 'reading is fine from a phone');
  assert.equal(phoneBlocked('PUT', '/api/brand-memory'), true, 'brand memory is changed on the laptop only (and this group does not change it)');
});

test('the page\'s request function passes a raw upload option through and calls an ordinary request exactly as before; an error keeps its code and status', async () => {
  const calls = [];
  const api = async (...args) => { calls.push(args); if (args[1] === '/x/fail') throw Object.assign(new Error('RAW-WORDS C:/Users/someone/x'), { code: 'validation_failed', status: 422 }); return 'ok'; };
  const request = plainRequests(api);
  await request('GET', '/x');
  await request('POST', '/x/up', 'file', { raw: true, headers: { 'Content-Type': 'audio/wav' } });
  assert.deepEqual(calls.map((c) => c.length), [3, 4]);
  assert.deepEqual(calls[1][3], { raw: true, headers: { 'Content-Type': 'audio/wav' } });
  await assert.rejects(() => request('POST', '/x/fail', 'file', { raw: true }), (err) => err.code === 'validation_failed' && err.status === 422); // its message may hold the app's words: this group never reads it (it tells an error by code)
});
