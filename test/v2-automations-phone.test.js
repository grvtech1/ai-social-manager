// R4-V2: the Automations route on a phone. A phone may stop publishing and pause a part; Release, Resume and switching a paused part on again are laptop
// actions (the server refuses them with a 403). The page shows them unavailable with the reason and, if one is pressed anyway, sends nothing. The route is run
// against a stub page (no browser, like the Today route tests): it paints markup, binds ONE click listener, and calls the api it is given.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, getElementById: () => null, documentElement: { dataset: {} }, createElement: () => ({}) };
globalThis.window ??= globalThis;
globalThis.location ??= { hash: '' };

const { render } = await import('../public/v2/features/automations/automations.route.js');

const PHONE_HOST = 'laptop.tail1234.ts.net';
const NOW = Date.parse('2026-11-05T12:00:00.000Z');
const SETTINGS = { publishing: { timezone: 'Asia/Kolkata' }, research: { dailyTime: '09:00' }, backup: { dailyTime: '02:30' }, analytics: { weeklyReportDay: 'Mon', weeklyReportTime: '09:00' }, export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' }, community: { fetchComments: true, keywordDm: { enabled: true, pollMinutes: 5 } }, production: { autoDraftDaysAhead: 2 }, imagePosts: { autoDraftPerDay: 1 } };
const OPS = (paused = {}, emergencyStop = false) => ({ emergencyStop, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...paused } });

/** A page that records its markup and its click listeners. `host` = the address the page was opened on (undefined: none, as in a test). */
async function open({ ops = OPS({ worker: true }, true), hostname, phoneScreen = false } = {}) {
  const log = { api: [], confirms: [], said: [], events: [] };
  const listeners = [];
  const win = { dispatchEvent: (ev) => log.events.push(ev.type), CustomEvent: class { constructor(type) { this.type = type; } }, ...(phoneScreen ? { matchMedia: () => ({ matches: true }) } : {}) };
  const doc = { defaultView: win, documentElement: { dataset: {} }, activeElement: null, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
  const page = { html: '', ownerDocument: doc, set innerHTML(v) { this.html = String(v); }, get innerHTML() { return this.html; }, contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener(type, fn) { if (type === 'click') listeners.push(fn); } };
  const deps = {
    api: async (method, path, body) => { log.api.push(`${method} ${path} ${JSON.stringify(body ?? null)}`); return {}; },
    appData: { load: async () => {}, store: { get: () => ({ snapshot: null }), subscribe: () => () => {} } },
    jobs: { subscribe: () => () => {} },
    load: async () => ({ settings: SETTINGS, ops, defaults: {}, jobs: [], jobsFailed: false, videos: [] }),
    say: (kind, text) => log.said.push(`${kind}: ${text}`), toast: () => {}, confirm: async (o) => { log.confirms.push(o); return true; }, now: () => NOW, win,
    ...(hostname === undefined ? {} : { hostname }),
  };
  await render(page, [], {}, deps);
  /** A click on a button (data-action) or on a switch (id), as the page would see it. */
  const click = async ({ action = null, switchId = null, checked = null, disabled = false }) => {
    const state = { 'aria-checked': checked === null ? null : String(checked), 'aria-disabled': disabled ? 'true' : null };
    const el = { id: switchId ?? '', tagName: 'BUTTON', getAttribute: (k) => (k === 'data-action' ? action : (state[k] ?? null)), setAttribute: (k, v) => { state[k] = v; }, removeAttribute: (k) => { delete state[k]; }, querySelector: () => null };
    const ev = { target: { closest: (sel) => ((switchId && sel.startsWith('button.switch')) || (action && sel === '[data-action]') ? el : null) }, preventDefault() {} };
    await Promise.all(listeners.map((fn) => fn(ev)));
    return { el, state };
  };
  return { page, log, click };
}

test('route: on the phone address Release, Resume and a paused part are shown unavailable; on the laptop addresses (and with no address, as in a test) they are live', async () => {
  const phone = await open({ hostname: PHONE_HOST });
  assert.ok(phone.page.html.includes('Only on the laptop'));
  assert.match(phone.page.html, /data-action="release"[^>]*aria-disabled="true"/);
  for (const host of ['127.0.0.1', 'localhost', '[::1]', undefined]) {
    const laptop = await open({ hostname: host });
    assert.equal(laptop.page.html.includes('Only on the laptop'), false, String(host));
  }
});

test('route on a phone: pressing the unavailable Release or Resume sends nothing and asks nothing', async () => {
  const h = await open({ ops: OPS({ worker: true }, true), hostname: PHONE_HOST });
  await h.click({ action: 'release', disabled: true });
  await h.click({ action: 'resume-worker', disabled: true });
  assert.deepEqual(h.log.api, []);
  assert.equal(h.log.confirms.length, 0);
});

test('route on a phone: a paused part\'s switch is unavailable (nothing is sent, nothing flips); a running part\'s switch still pauses it', async () => {
  const h = await open({ ops: OPS({ worker: true }), hostname: PHONE_HOST });
  const resume = await h.click({ switchId: 'au-ps-worker', checked: false, disabled: true });
  assert.deepEqual(h.log.api, [], 'a resume is not sent');
  assert.equal(resume.state['aria-checked'], 'false', 'the switch did not flip');
  const pause = await h.click({ switchId: 'au-ps-scheduler', checked: true });
  assert.deepEqual(h.log.api, ['POST /api/ops/pause {"component":"scheduler","paused":true}'], 'a pause is sent');
  assert.equal(pause.state['aria-checked'], 'false', 'it flipped at once (the page is drawn again from the server after it)');
});

test('route on a phone: the folds (quiet groups closed) and the laptop lock (Release unavailable) hold at the same time', async () => {
  const h = await open({ ops: OPS({ worker: true }, true), hostname: PHONE_HOST, phoneScreen: true });
  assert.match(h.page.html, /<details class="au-group"/, 'the routines are in folds');
  assert.equal(/<details class="au-group"[^>]*\sopen/.test(h.page.html), false, 'no failure: every fold is closed on a phone screen');
  assert.match(h.page.html, /data-action="release"[^>]*aria-disabled="true"/, 'Release is unavailable on the phone address');
  assert.ok(h.page.html.includes('Only on the laptop'));
  const pc = await open({ ops: OPS({ worker: true }, true), hostname: '127.0.0.1' });
  assert.match(pc.page.html, /<details class="au-group"[^>]*\sopen/, 'a wide screen opens every fold');
  assert.equal(pc.page.html.includes('Only on the laptop'), false);
});

test('route on the laptop: Release and Resume work as before', async () => {
  const h = await open({ ops: OPS({ worker: true }, true), hostname: '127.0.0.1' });
  await h.click({ action: 'release' });
  await h.click({ action: 'resume-worker' });
  assert.deepEqual(h.log.api, ['POST /api/ops/emergency-stop {"on":false}', 'POST /api/ops/pause {"component":"worker","paused":false}']);
});

// ---------- the routine switches on a phone (review M3) ----------
// The server refuses every change to the settings from a phone (PUT /api/settings is laptop only, src/web/phone.js PHONE_BLOCKED) and it refuses a resume
// (POST /api/ops/pause with paused:false). So on the phone address the five routine switches that write a setting are unavailable in BOTH directions,
// and the publishing switch is unavailable only when turning it ON (a pause is allowed from a phone). Each says "Only on the laptop".
const SETTING_ROUTINES = ['scripts', 'imageposts', 'comments', 'dm', 'bundle'];
const switchTag = (html, id) => new RegExp(`<button[^>]*id="au-sw-${id}"[^>]*>`).exec(html)?.[0] ?? '';

test('phone: a routine switch that writes a setting is unavailable (on or off) with its reason; the others are not touched', async () => {
  const phone = await open({ ops: OPS(), hostname: PHONE_HOST });
  for (const id of SETTING_ROUTINES) {
    const tag = switchTag(phone.page.html, id);
    assert.match(tag, /aria-disabled="true"/, `${id} is unavailable on the phone`);
    assert.match(tag, /aria-describedby="au-sw-why-/, `${id} names why`);
    assert.ok(phone.page.html.includes(`id="au-sw-why-${id}"`), `${id}: the reason is text on the page`);
  }
  assert.ok((phone.page.html.match(/id="au-sw-why-/g) ?? []).length >= SETTING_ROUTINES.length);
  const laptop = await open({ ops: OPS(), hostname: '127.0.0.1' });
  for (const id of SETTING_ROUTINES) assert.doesNotMatch(switchTag(laptop.page.html, id), /aria-disabled/, `${id} works on the laptop`);
  assert.equal(laptop.page.html.includes('au-sw-why-'), false);
});

test('phone: the publishing switch can be turned OFF (a pause is allowed) but not ON again (a resume is the laptop\'s)', async () => {
  const running = await open({ ops: OPS(), hostname: PHONE_HOST });
  assert.doesNotMatch(switchTag(running.page.html, 'publish'), /aria-disabled/, 'running: it can be paused from the phone');
  const paused = await open({ ops: OPS({ publishing: true }), hostname: PHONE_HOST });
  assert.match(switchTag(paused.page.html, 'publish'), /aria-disabled="true"/, 'paused: turning it on is a resume');
  assert.ok(paused.page.html.includes('id="au-sw-why-publish"'));
  const laptop = await open({ ops: OPS({ publishing: true }), hostname: 'localhost' });
  assert.doesNotMatch(switchTag(laptop.page.html, 'publish'), /aria-disabled/, 'the laptop can always resume');
});

test('route on a phone: pressing an unavailable routine switch sends nothing and the switch does not flip; the allowed pause still goes', async () => {
  const h = await open({ ops: OPS({ publishing: true }), hostname: PHONE_HOST });
  const locked = await h.click({ switchId: 'au-sw-publish', checked: false, disabled: true });
  const setting = await h.click({ switchId: 'au-sw-scripts', checked: true, disabled: true });
  assert.deepEqual(h.log.api, [], 'nothing reached the server');
  assert.equal(locked.state['aria-checked'], 'false');
  assert.equal(setting.state['aria-checked'], 'true');
  const ok = await open({ ops: OPS(), hostname: PHONE_HOST });
  const pause = await ok.click({ switchId: 'au-sw-publish', checked: true });
  assert.deepEqual(ok.log.api, ['POST /api/ops/pause {"component":"publishing","paused":true}'], 'a pause from the phone is sent');
  assert.equal(pause.state['aria-checked'], 'false');
});
