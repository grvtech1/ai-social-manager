// App v5 (UI3 Settings slice C3): the Operations group inside the Settings screen (settings.route.js -> settings.page.js), on stand-in elements.
// What this proves: #/settings/operations opens the group; its cards are read only when the group is on screen (and again each time it is opened); a press
// goes through the group's own calls, never the Save bar; a deep link only scrolls and focuses, and a hostile one selects nothing; a phone address reads and
// sends nothing; "laptop only" from the app limits the page; the Riso card is on the page only while the saved Riso switch is exactly on; leaving removes
// what the group added and a late answer draws nothing. What it cannot prove: real layout, real focus, a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLeaveRegistry } from '../public/v2/core/leave-guard.js';
import { standIn, freshState, risoState, refusal, HOSTILE, NAME_A } from './v5-ops-fixtures.mjs';
import { opsDom } from './v5-ops-dom-rig.mjs';

globalThis.document ??= { querySelector: () => null }; // the shared request code reads the page's token when it loads
const { mount } = await import('../public/v5/features/settings/settings.route.js');
const { resolveTarget } = await import('../public/v5/features/settings/settings.model.js');
const { operations: S } = await import('../public/v5/strings/en.operations.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 18; i += 1) await tick(); };
const GETS = ['GET /api/bundles', 'GET /api/calendar?', 'GET /api/cloud/accounts', 'GET /api/cloud/batches', 'GET /api/content?state=approved', 'GET /api/content?state=scripted', 'GET /api/costs', 'GET /api/dataflows', 'GET /api/films', 'GET /api/jobs', 'GET /api/logs', 'GET /api/ops', 'GET /api/ops/health', 'GET /api/ops/pulse', 'GET /api/settings', 'GET /api/settings', 'GET /api/settings'];

function rig({ hostname = 'localhost', route = { rest: ['operations'], params: {} }, state = freshState(), rules = {} } = {}) {
  const doc = { activeElement: null, body: { name: 'body' }, addEventListener() {}, removeEventListener() {} };
  doc.activeElement = doc.body;
  const dom = opsDom(doc);
  const app = standIn({ state, rules });
  const handlers = new Map();
  const counts = { added: 0, removed: 0 };
  const go = [{ dataset: { go: 'operations' } }, { dataset: { go: 'rules' } }];
  const view = {
    innerHTML: '', ownerDocument: doc,
    addEventListener(type, fn) { counts.added += 1; handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { counts.removed += 1; handlers.set(type, (handlers.get(type) ?? []).filter((f) => f !== fn)); },
    removeAttribute() {}, setAttribute() {}, contains: () => false,
    querySelector: (sel) => (sel === '[data-slot="operations"]' ? dom.box : null),
    querySelectorAll: () => [],
  };
  const win = { reloads: 0, location: { hostname, hash: '#/settings', reload() { win.reloads += 1; } }, confirmAsked: [], CustomEvent, dispatchEvent() {}, confirm(t) { win.confirmAsked.push(t); return false; }, addEventListener() {}, removeEventListener() {} };
  const leave = createLeaveRegistry();
  const stop = mount(view, route, { win, api: app.request, leave: leave.set });
  const fire = (type, ev) => { for (const fn of handlers.get(type) ?? []) fn(ev); };
  const click = (target) => fire('click', { target });
  const goTo = (i) => click({ closest: (sel) => (sel === '[data-go]' ? go[i] : null) });
  const one = (kind, key) => dom.buttons({ ops: 'act', kind, ...(key ? { key } : {}) })[0];
  const gets = () => app.calls.filter(([m]) => m === 'GET').map(([m, p]) => `${m} ${p.replace(/from=.*/, '')}`); // the days of the plan change with the date
  return { app, dom, view, win, doc, stop, counts, fire, click, goTo, one, gets, posts: app.posts, region: (n) => dom.box.region(n) };
}

test('#/settings/operations opens the group and reads each card once; nothing is sent', { timeout: 10000 }, async () => {
  const r = rig();
  await flush();
  assert.deepEqual(r.gets().slice(1).sort(), GETS, 'the page\'s own settings read, then every card once');
  assert.equal(r.gets()[0], 'GET /api/settings');
  assert.deepEqual(r.posts(), []);
  assert.match(r.view.innerHTML, /data-slot="operations"/);
  assert.match(r.region('jobs').html, /Look for new ideas/);
  assert.match(r.region('backups').html, /Dec, \d{1,2}:\d\d [ap]m/, 'a backup is named by its date');
  r.stop();
});

test('another group reads nothing of the operations; opening Operations reads once, and again each time it is opened', { timeout: 10000 }, async () => {
  const r = rig({ route: { rest: ['rules'], params: {} } });
  await flush();
  assert.deepEqual(r.gets(), ['GET /api/settings'], 'nothing about jobs, backups or Riso is asked for a page that does not show it');
  r.goTo(0);
  await flush();
  assert.deepEqual(r.gets().slice(1).sort(), GETS);
  r.goTo(1);
  await flush();
  r.app.calls.length = 0;
  r.goTo(0);
  await flush();
  assert.deepEqual(r.gets().sort(), GETS, 'opened again: read again');
  assert.deepEqual(r.posts(), []);
  r.stop();
});

test('the page opens on Safety by default and reads nothing of the operations', { timeout: 10000 }, async () => {
  const r = rig({ route: { rest: [], params: {} } });
  await flush();
  assert.ok(!r.gets().some((g) => /jobs|costs|dataflows|logs|cloud|riso|health/.test(g)));
  r.stop();
});

test('a change goes through the group\'s own calls: a confirm first, one request, and the Save bar is never involved', { timeout: 10000 }, async () => {
  const r = rig();
  await flush();
  r.click(r.one('backup-delete', NAME_A));
  assert.deepEqual(r.posts(), [], 'a confirm comes first');
  assert.deepEqual(r.win.confirmAsked, [], 'the page\'s own confirm box is not used: the confirm is in the card, with Cancel first');
  r.click(r.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.deepEqual(r.posts(), [['POST', '/api/ops/backup/delete', { name: NAME_A }]]);
  assert.match(r.region('backups').html, /The backup is deleted\./);
  assert.ok(!r.app.calls.some(([m, p]) => m === 'PUT' || p === '/api/brand-memory'), 'no save');
  r.stop();
});

test('saving the accounts is the one change that writes the settings, with only the four roles', { timeout: 10000 }, async () => {
  const r = rig();
  await flush();
  for (const el of r.dom.box.querySelectorAll('[data-ops-pick="role"]')) { el.value = '2'; r.fire('change', { target: el }); }
  r.click(r.one('cloud-roles'));
  r.click(r.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.deepEqual(r.posts(), [['PUT', '/api/settings', { cloud: { accounts: { render: 2, transcribe: 2, clips: 2, voice: 2 } } }]]);
  r.stop();
});

test('a deep link only scrolls and focuses; a hostile one selects nothing; nothing is sent', { timeout: 10000 }, async () => {
  const r = rig({ route: { rest: ['operations'], params: { field: 'vault' } } });
  await flush();
  assert.equal(r.region('vault').scrolled, 1);
  assert.equal(r.region('vault').focused, 1);
  assert.deepEqual(r.posts(), []);
  r.stop();
  for (const odd of ['__proto__', 'constructor', '../x', '%2e%2e', 'x'.repeat(5000), 'VAULT', '']) {
    const t = rig({ route: { rest: ['operations'], params: { field: odd } } });
    await flush();
    for (const reg of t.dom.box.regions()) assert.equal(reg.scrolled, 0, `${odd.slice(0, 12)} scrolled ${reg.dataset.region}`);
    assert.deepEqual(t.posts(), []);
    t.stop();
  }
});

test('the address of the group: a card name from a fixed list, anything else is the group alone', () => {
  assert.deepEqual(resolveTarget(['operations'], {}), { group: 'operations', field: null });
  assert.deepEqual(resolveTarget(['operations'], { field: 'riso' }), { group: 'operations', field: 'riso' });
  assert.deepEqual(resolveTarget(['operations'], { field: 'backups' }), { group: 'operations', field: 'backups' });
  for (const odd of ['__proto__', 'constructor', 'toString', '../x', 'x'.repeat(5000), ['jobs'], {}, 5]) assert.deepEqual(resolveTarget(['operations'], { field: odd }), { group: 'operations', field: null }, String(odd).slice(0, 12));
});

test('a phone address reads and shows; it draws no change button and sends nothing', { timeout: 10000 }, async () => {
  const r = rig({ hostname: '192.168.0.9', state: freshState({ riso: risoState() }) });
  await flush();
  assert.equal(r.dom.buttons({ ops: 'act' }).length, 0);
  assert.match(r.region('top').html, new RegExp(S.phoneLine.slice(0, 30)));
  assert.match(r.region('riso').html, /In use: a1b2c3d4e5f6/);
  assert.deepEqual(r.posts(), []);
  r.click(r.dom.buttons({ ops: 'look' })[0]);
  await flush();
  assert.deepEqual(r.posts(), []);
  r.stop();
});

test('the app says "laptop only" to a page that thought it was on the laptop: the group and the whole page limit themselves', { timeout: 10000 }, async () => {
  const r = rig({ rules: { 'POST /api/ops/backup/delete': { throw: refusal('laptop_only', 403, 'Backups are laptop only: C:\\Users\\x\\secret') } } });
  await flush();
  r.click(r.one('backup-delete', NAME_A));
  r.click(r.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.equal(r.posts().length, 1);
  assert.match(r.region('backups').html, /Only on the laptop\./);
  assert.equal(r.dom.buttons({ ops: 'act' }).length, 0, 'the change buttons are gone');
  assert.ok(r.view.innerHTML.includes('Change this at the laptop'), 'the whole page is read-only now');
  assert.doesNotMatch(r.view.innerHTML + r.region('backups').html, /secret|Users/);
  r.stop();
});

test('the Riso card: not on the page while the switch is off; on the page, with its calls, while it is exactly on', { timeout: 10000 }, async () => {
  const off = rig();
  await flush();
  assert.equal(off.region('riso').hidden, true);
  assert.ok(!off.app.calls.some(([, p]) => p.startsWith('/api/riso')));
  off.stop();
  const on = rig({ state: freshState({ riso: risoState() }) });
  await flush();
  assert.equal(on.region('riso').hidden, false);
  on.click(on.one('riso-update'));
  assert.deepEqual(on.posts(), []);
  on.click(on.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.deepEqual(on.posts(), [['POST', '/api/riso/engine/update', undefined]]);
  assert.match(on.region('riso').html, /A new pack was made: fedcba987654\./);
  on.stop();
});

test('hostile text from the app reaches the page only as text', { timeout: 10000 }, async () => {
  const state = freshState();
  state.jobs.unshift({ id: 'job_evil1', type: HOSTILE, status: 'failed', attempts: 1, max_attempts: 3, last_error: HOSTILE, result: { file: HOSTILE } });
  const r = rig({ state });
  await flush();
  const page = [...r.dom.box.regions()].map((x) => x.html).join('');
  assert.doesNotMatch(page, /<img/i);
  assert.doesNotMatch(r.view.innerHTML, /<img/i);
  r.stop();
});

test('leaving removes every listener the group added and a late answer draws nothing', { timeout: 10000 }, async () => {
  let release;
  const held = new Promise((res) => { release = res; });
  const r = rig({ rules: { 'GET /api/jobs': { hold: held } } });
  await tick();
  await tick();
  const before = r.region('jobs').html;
  r.stop();
  assert.equal(r.counts.added, r.counts.removed, 'every listener of the page, Operations included, was removed');
  release();
  await flush();
  assert.equal(r.region('jobs').html, before, 'nothing was drawn after leaving');
  assert.deepEqual(r.posts(), []);
});

test('a stale page: Reload page (no Try again) on the card whose read was refused; it reloads once and sends nothing', { timeout: 10000 }, async () => {
  const r = rig({ rules: { 'GET /api/costs': { throw: refusal('csrf', 403) } } });
  await flush();
  assert.match(r.region('costs').html, /data-ops="reload"[^>]*>Reload page</);
  assert.doesNotMatch(r.region('costs').html, /data-ops="retry"/);
  const before = r.app.calls.length;
  r.click(r.dom.buttons({ ops: 'reload', part: 'costs' })[0]);
  assert.equal(r.win.reloads, 1);
  assert.equal(r.app.calls.length, before);
  r.stop();
});
