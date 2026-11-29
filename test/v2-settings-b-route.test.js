// R4-V2 P7-S2: the Settings route (settings.route.js) run against the fake DOM of v2-fake-dom.mjs: the frame, the six-section menu, which module draws
// which section, the fallback to the earlier Settings page, the phone, Save / Discard / Ctrl+S, and cleanup. Dependency-free. Markup goes through an
// injected `paint` (the fake DOM has no innerHTML); every element the page looks up is built from nodes, so the flow is exercised for real.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');
const R = await import('../public/v2/features/settings/settings.route.js');

const SETTINGS = () => ({ settings: { brand: { name: 'AI PopUp' }, production: { voice: { kokoroSpeed: 1.1 } } }, brandMemory: { doList: [], avoidList: [], vocabulary: [], notes: '' }, problems: [] });
const tick = () => new Promise((r) => setImmediate(r));

function rig({ hostname = '127.0.0.1', load, settings = SETTINGS(), apiFail = false, confirm } = {}) {
  const doc = createDocument();
  const pageEl = doc.createElement('div');
  doc.body.append(pageEl);
  const calls = [];
  const said = [];
  const dispatched = [];
  const drawn = [];
  const win = { location: { hostname, hash: '#/settings/voice' }, CustomEvent: class { constructor(type) { this.type = type; } }, dispatchEvent(e) { dispatched.push(e.type); }, addEventListener() {}, removeEventListener() {} };
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    if (apiFail && path === '/api/settings' && method === 'GET') throw new Error('offline');
    if (method === 'GET') return settings;
    return { ...settings.settings, ...body, brand: { ...settings.settings.brand, ...(body.brand ?? {}) } };
  };
  const deps = {
    doc, win, api, hostname, say: (k, t) => said.push([k, t]),
    ask: (key, fetcher) => fetcher(), paint: (el, m) => { el.markup = String(m); },
    load: load ?? (async (name) => ({ render: async (body, rest, params, ctx) => { drawn.push({ name, rest, params, ctx }); return { destroy() { drawn.push({ destroyed: name }); } }; } })),
    legacy: async (body, section, params) => { drawn.push({ legacy: section, params }); },
    confirm: confirm ?? (async () => false), go: () => {},
  };
  return { doc, pageEl, calls, said, dispatched, drawn, win, deps };
}
const $ = (page, sel) => page.querySelector(sel);
const clickBar = (slot, action) => { const ev = new FakeEvent('click'); ev.target = { closest: (sel) => (sel.includes('data-action') ? { dataset: { action } } : null) }; slot.dispatchEvent(ev); };

test('the frame: page header with the section name, a six-link menu with the current one marked, a body, a bar', async () => {
  const r = rig();
  await R.render(r.pageEl, ['voice'], {}, r.deps);
  assert.equal(r.pageEl.getAttribute('data-screen'), 'settings');
  const [header, layout] = r.pageEl.children;
  assert.match(header.markup, /<h1[^>]*>Voice and video<\/h1>/);
  assert.match(header.markup, /class="strip mono">Settings</);
  const nav = $(layout, 'nav.pps-nav');
  assert.equal(nav.getAttribute('aria-label'), 'Settings sections');
  assert.equal((nav.markup.match(/<a class="pps-nav-link"/g) ?? []).length, 6);
  assert.match(nav.markup, /href="#\/settings\/voice" aria-current="page">Voice and video</);
  assert.equal((nav.markup.match(/aria-current/g) ?? []).length, 1);
  assert.ok($(layout, '#pps-body') && $(layout, '#pps-status'));
});

test('the six sections open in the menu order and an unknown or missing one opens Accounts', async () => {
  for (const [rest, want] of [[[], 'accounts'], [['nope'], 'accounts'], [['brand'], 'brand'], [['rules'], 'rules'], [['system'], 'system']]) {
    const r = rig();
    await R.render(r.pageEl, rest, {}, r.deps);
    assert.equal(r.drawn[0].name, want, rest.join('/'));
  }
});

test('the section module gets the body, the rest of the address, the params and a context with the edit store', async () => {
  const r = rig();
  await R.render(r.pageEl, ['voice', 'extra'], { tab: 'captions' }, r.deps);
  const call = r.drawn[0];
  assert.deepEqual(call.rest, ['extra']);
  assert.deepEqual(call.params, { tab: 'captions' });
  assert.equal(call.ctx.laptop, true);
  assert.equal(call.ctx.section, 'voice');
  assert.equal(call.ctx.edits.baselineValue('brand.name'), 'AI PopUp');
  assert.ok(Object.isFrozen(call.ctx));
});

test('a section whose v2 file does not exist yet shows the earlier Settings page at the matching tab (S1 not merged)', async () => {
  const r = rig({ load: async () => { throw new Error('404'); } });
  await R.render(r.pageEl, ['accounts'], { tab: 'phone' }, r.deps);
  assert.deepEqual(r.drawn, [{ legacy: 'accounts', params: { tab: 'phone' } }]);
});

test('one of our own sections that fails to load says so; it never falls back to the earlier page', async () => {
  const r = rig({ load: async () => { throw new Error('boom'); } });
  const quiet = console.error; console.error = () => {};
  try { await R.render(r.pageEl, ['voice'], {}, r.deps); } finally { console.error = quiet; }
  assert.match($(r.pageEl, '#pps-body').markup, /Settings did not load/);
  assert.deepEqual(r.drawn, []);
  assert.deepEqual(r.said.at(-1), ['assertive', 'Settings did not load. Try again.']);
});

test('settings that cannot be read: an error with Try again, said out loud, and the menu still works', async () => {
  const r = rig({ apiFail: true });
  await R.render(r.pageEl, ['brand'], {}, r.deps);
  assert.match($(r.pageEl, '#pps-body').markup, /data-action="retry"/);
  assert.equal(r.said.at(-1)[0], 'assertive');
  assert.match($(r.pageEl, 'nav.pps-nav').markup, /Brand and look/);
});

test('Try again after a failed load draws the page, and leaving then removes every listener the retry added (the new leave guard too)', async () => {
  const r = rig();
  let failing = true;
  const real = r.deps.api;
  r.deps.api = async (method, path, body) => { if (failing && method === 'GET' && path === '/api/settings') throw new Error('offline'); return real(method, path, body); };
  const first = await R.render(r.pageEl, ['voice'], {}, r.deps);
  assert.equal(r.doc.listenerCount('click'), 0, 'a page that did not load has no leave guard yet');
  failing = false;
  const ev = new FakeEvent('click');
  ev.target = { closest: (sel) => (sel.includes('retry') ? { dataset: { action: 'retry' } } : null) };
  $(r.pageEl, '#pps-body').dispatchEvent(ev);
  await tick(); await tick();
  assert.equal(r.drawn.length, 1, 'the section is drawn by the retry');
  assert.equal(r.doc.listenerCount('click'), 1, 'the retry has its own leave guard');
  assert.equal(r.pageEl.listenerCount('keydown'), 1);
  first.destroy();
  assert.equal(r.doc.listenerCount('click'), 0, 'destroying the page destroys what the retry made');
  assert.equal(r.pageEl.listenerCount('keydown'), 0);
  assert.ok(r.drawn.some((d) => d.destroyed === 'voice'));
});

test('a retry that is still loading when the page is left is destroyed as soon as it finishes; two quick clicks make one retry', async () => {
  const r = rig();
  let failing = true;
  let release;
  const gate = new Promise((res) => { release = res; });
  const real = r.deps.api;
  let gets = 0;
  r.deps.api = async (method, path, body) => {
    if (method === 'GET' && path === '/api/settings') { gets += 1; if (failing) throw new Error('offline'); await gate; }
    return real(method, path, body);
  };
  const first = await R.render(r.pageEl, ['voice'], {}, r.deps);
  failing = false;
  const body = $(r.pageEl, '#pps-body');
  const click = () => { const ev = new FakeEvent('click'); ev.target = { closest: (sel) => (sel.includes('retry') ? { dataset: { action: 'retry' } } : null) }; body.dispatchEvent(ev); };
  click(); click();
  await tick();
  first.destroy();
  release();
  await tick(); await tick();
  assert.equal(gets, 2, 'one first load and one retry');
  assert.equal(r.doc.listenerCount('click'), 0, 'the late retry cleaned up after itself');
  assert.equal(r.pageEl.listenerCount('keydown'), 0);
});

test('a phone gets the same page, read-only: the note says why and the controller refuses to save', async () => {
  const r = rig({ hostname: 'laptop.tail1234.ts.net' });
  await R.render(r.pageEl, ['brand'], {}, r.deps);
  assert.equal(r.drawn[0].ctx.laptop, false);
  assert.match($(r.pageEl, '.pps-notes').markup, /only be changed on the laptop/);
  r.drawn[0].ctx.edits.apply('brand.name', 'X');
  clickBar(r.pageEl.querySelectorAll('.pps-bar')[1], 'save');
  await tick();
  assert.equal(r.calls.filter((c) => c[0] === 'PUT').length, 0);
});

test('a phone sees the laptop-only reason on every section, accounts, ai and system included; a laptop sees it on none', async () => {
  for (const section of ['accounts', 'brand', 'voice', 'ai', 'rules', 'system']) {
    const phone = rig({ hostname: 'laptop.tail1234.ts.net' });
    await R.render(phone.pageEl, [section], {}, phone.deps);
    assert.match($(phone.pageEl, '.pps-notes').markup ?? '', /data-tone="info">Settings can only be changed on the laptop/, `${section} on a phone`);
    const laptop = rig();
    await R.render(laptop.pageEl, [section], {}, laptop.deps);
    assert.ok(!/only be changed on the laptop/.test($(laptop.pageEl, '.pps-notes').markup ?? ''), `${section} on a laptop`);
  }
});

test('the save hint and the invalid-settings note stay with our own sections only', async () => {
  const r = rig({ settings: { ...SETTINGS(), problems: [{ path: 'brand.name', message: 'x' }] } });
  await R.render(r.pageEl, ['accounts'], {}, r.deps);
  assert.ok(!$(r.pageEl, '.pps-notes').markup, 'Accounts draws no note of ours on a laptop');
  const own = rig({ settings: { ...SETTINGS(), problems: [{ path: 'brand.name', message: 'x' }] } });
  await R.render(own.pageEl, ['brand'], {}, own.deps);
  assert.match($(own.pageEl, '.pps-notes').markup, /Press Ctrl\+S to save/);
  assert.match($(own.pageEl, '.pps-notes').markup, /: Brand name\. /, 'the note names the setting by its label');
  assert.doesNotMatch($(own.pageEl, '.pps-notes').markup, /brand\.name/, 'and never by its dotted path (L9; this test used to expect the raw path)');
});

test('no change, no bar; one change, "Save 1 change"; typing the old value back removes the bar', async () => {
  const r = rig();
  await R.render(r.pageEl, ['brand'], {}, r.deps);
  const slot = r.pageEl.querySelectorAll('.pps-bar')[1];
  assert.equal(slot.markup, '');
  const { edits } = r.drawn[0].ctx;
  edits.apply('brand.name', 'New');
  assert.match(slot.markup, /Save 1 change</);
  edits.apply('brand.name', 'AI PopUp');
  assert.equal(slot.markup, '');
});

test('Save sends only the changed field, clears the bar, says "Saved 1 change." and tells the shell the settings changed', async () => {
  const r = rig();
  await R.render(r.pageEl, ['brand'], {}, r.deps);
  const slot = r.pageEl.querySelectorAll('.pps-bar')[1];
  const status = $(r.pageEl, '#pps-status');
  r.drawn[0].ctx.edits.apply('brand.name', 'New');
  clickBar(slot, 'save');
  await tick(); await tick();
  assert.deepEqual(r.calls.filter((c) => c[0] === 'PUT'), [['PUT', '/api/settings', { brand: { name: 'New' } }]]);
  assert.equal(slot.markup, '');
  assert.equal(status.textContent, 'Saved 1 change.');
  assert.equal(status.getAttribute('data-tone'), 'ok');
  assert.equal(status.hidden, false);
  assert.deepEqual(r.dispatched, ['app:settings-changed']);
  assert.deepEqual(r.said.at(-1), ['polite', 'Saved 1 change.']);
  assert.equal(r.doc.activeElement, status, 'the Save button left the page: focus goes to the result, not to nowhere');
});

test('a change after "Saved" clears the Saved line', async () => {
  const r = rig();
  await R.render(r.pageEl, ['brand'], {}, r.deps);
  const { edits } = r.drawn[0].ctx;
  edits.apply('brand.name', 'New');
  clickBar(r.pageEl.querySelectorAll('.pps-bar')[1], 'save');
  await tick(); await tick();
  edits.apply('brand.name', 'Newer');
  assert.equal($(r.pageEl, '#pps-status').hidden, true);
});

test('Ctrl+S inside the page saves; a plain S does not', async () => {
  const r = rig();
  await R.render(r.pageEl, ['voice'], {}, r.deps);
  r.drawn[0].ctx.edits.apply('brand.name', 'New');
  const plain = new FakeEvent('keydown', { key: 's' });
  r.pageEl.dispatchEvent(plain);
  assert.ok(!plain.defaultPrevented);
  const ctrl = new FakeEvent('keydown', { key: 's', ctrlKey: true });
  r.pageEl.dispatchEvent(ctrl);
  assert.ok(ctrl.defaultPrevented, 'kept from the browser');
  await tick(); await tick();
  assert.equal(r.calls.filter((c) => c[0] === 'PUT').length, 1);
});

test('Discard drops the changes, draws the section again from the saved values and puts focus on the result', async () => {
  const r = rig();
  await R.render(r.pageEl, ['brand'], {}, r.deps);
  r.drawn[0].ctx.edits.apply('brand.name', 'New');
  clickBar(r.pageEl.querySelectorAll('.pps-bar')[1], 'discard');
  await tick(); await tick();
  assert.equal(r.drawn[0].ctx.edits.count(), 0);
  assert.ok(r.drawn.some((d) => d.destroyed === 'brand'), 'the old section was closed');
  assert.equal(r.drawn.filter((d) => d.name === 'brand').length, 2, 'drawn twice');
  assert.deepEqual(r.said.at(-1), ['polite', 'Changes discarded.']);
  assert.equal(r.doc.activeElement, $(r.pageEl, '#pps-status'));
});

test('a bad number blocks the save, sends nothing and puts focus on that field', async () => {
  const r = rig();
  const input = r.doc.createElement('input');
  const wrap = r.doc.createElement('div');
  wrap.setAttribute('data-path', 'production.voice.kokoroSpeed');
  wrap.append(input);
  r.deps.load = async () => ({ render: async (body, rest, params, ctx) => { body.append(wrap); r.drawn.push({ ctx }); } });
  await R.render(r.pageEl, ['voice'], {}, r.deps);
  r.drawn[0].ctx.edits.apply('production.voice.kokoroSpeed', 'abc', 'number');
  clickBar(r.pageEl.querySelectorAll('.pps-bar')[1], 'save');
  await tick();
  assert.equal(r.calls.filter((c) => c[0] === 'PUT').length, 0);
  assert.equal(r.doc.activeElement, input);
  assert.equal(r.said.at(-1)[0], 'assertive');
  assert.match($(r.pageEl, '#pps-status').textContent, /^Fix 1 field first: Kokoro speed\.$/);
});

test('with unsaved changes a click on another page asks first; the default is to stay', async () => {
  let asked = null;
  const r = rig({ confirm: async (opts) => { asked = opts; return false; } });
  await R.render(r.pageEl, ['voice'], {}, r.deps);
  r.drawn[0].ctx.edits.apply('brand.name', 'New');
  const ev = new FakeEvent('click');
  ev.target = { closest: () => ({ getAttribute: () => '#/videos' }) };
  r.doc.dispatchEvent(ev);
  await tick();
  assert.ok(ev.defaultPrevented);
  assert.equal(asked.title, 'Leave without saving?');
  assert.equal(asked.cancelLabel, 'Stay here');
  assert.equal(asked.danger, false);
  assert.equal(r.drawn[0].ctx.edits.count(), 1, 'staying keeps the changes');
});

test('destroy closes the section and removes every listener it added', async () => {
  const r = rig();
  const page = await R.render(r.pageEl, ['voice'], {}, r.deps);
  assert.equal(r.pageEl.listenerCount('keydown'), 1);
  assert.equal(r.doc.listenerCount('click'), 1);
  page.destroy();
  assert.equal(r.pageEl.listenerCount('keydown'), 0);
  assert.equal(r.doc.listenerCount('click'), 0);
  assert.ok(r.drawn.some((d) => d.destroyed === 'voice'));
});

test('a section that finishes drawing after the page was left is closed at once', async () => {
  let release;
  const gate = new Promise((res) => { release = res; });
  const closed = [];
  const r = rig({ load: async () => { await gate; return { render: async () => ({ destroy() { closed.push('late'); } }) }; } });
  const pending = R.render(r.pageEl, ['voice'], {}, r.deps);
  await tick();
  release();
  const page = await pending;
  page.destroy();
  assert.deepEqual(closed, ['late']);
});

test('ROUTE_ROW is a v2 row for the settings name only', () => {
  assert.equal(R.ROUTE_ROW.kind, 'v2');
  assert.equal(R.ROUTE_ROW.key, 'settings');
  assert.ok(R.ROUTE_ROW.match({ name: 'settings' }) && !R.ROUTE_ROW.match({ name: 'today' }));
  assert.equal(typeof R.ROUTE_ROW.load, 'function');
});

test('Retry after a failed load keeps the second render: leaving the page closes it (no listener is left behind)', async () => {
  const r = rig({});
  let fail = true;
  const inner = r.deps.api;
  r.deps.api = async (...a) => { if (fail && a[0] === 'GET' && a[1] === '/api/settings') throw new Error('offline'); return inner(...a); };
  const first = await R.render(r.pageEl, ['brand'], {}, r.deps);
  const body = $(r.pageEl, '#pps-body');
  assert.match(body.markup, /data-action="retry"/);
  fail = false;
  const ev = new FakeEvent('click');
  ev.target = { closest: () => ({}) };
  body.dispatchEvent(ev);
  await tick();
  await tick();
  assert.ok(r.drawn.some((d) => d.name === 'brand'), 'the retry drew the section');
  first.destroy();
  assert.ok(r.drawn.some((d) => d.destroyed === 'brand'), 'closing the first handle closes the retried page');
});

// L9: the note about saved settings that were not valid used to print the raw dotted setting paths.
test('the "saved settings were not valid" note names each setting in plain words, never a dotted path', async () => {
  const problems = [
    { path: 'production.captions.kinetic.accent', message: 'bad colour' }, // a field with its own label
    { path: 'production.video.somethingNew', message: 'bad' }, // no label: the area it belongs to
    { path: 'production.audio.somethingElse', message: 'bad' }, // same area again: named once
    { path: 'zzz.unknown.thing', message: 'bad' }, // nothing known: a plain fallback
    { path: '', message: 'the whole file' }, // no path: all settings
  ];
  const r = rig({ settings: { ...SETTINGS(), problems } });
  await R.render(r.pageEl, ['voice'], {}, r.deps);
  const notes = $(r.pageEl, '.pps-notes').markup;
  assert.match(notes, /Some saved settings were not valid/);
  assert.match(notes, /Word by word accent colour/);
  assert.doesNotMatch(notes, /\w+\.\w+\.\w+|production\.|zzz/, 'no dotted path is shown');
  assert.equal((notes.match(/Voice and video/g) ?? []).length, 1, 'an area is named once, however many of its settings are wrong');
  assert.match(notes, /another setting/);
  assert.match(notes, /all settings/);
});

test('a bad field inside a closed fold on a hidden tab: Save opens the fold, shows the tab and then focuses the field', async () => {
  const r = rig();
  const input = r.doc.createElement('input');
  const wrap = r.doc.createElement('div');
  wrap.setAttribute('data-path', 'budget.dailyUsd');
  wrap.append(input);
  const details = r.doc.createElement('details');
  details.append(wrap);
  const panel = r.doc.createElement('div');
  panel.setAttribute('role', 'tabpanel');
  panel.id = 'panel-2';
  panel.hidden = true;
  panel.append(details);
  const tab = r.doc.createElement('button');
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'panel-2');
  tab.addEventListener('click', () => { panel.hidden = false; });
  r.deps.load = async () => ({ render: async (body, rest, params, ctx) => { body.append(tab, panel); r.drawn.push({ ctx }); } });
  await R.render(r.pageEl, ['voice'], {}, r.deps);
  r.drawn[0].ctx.edits.apply('budget.dailyUsd', 'abc', 'number');
  clickBar(r.pageEl.querySelectorAll('.pps-bar')[1], 'save');
  await tick();
  assert.equal(details.hasAttribute('open'), true, 'the fold is opened');
  assert.equal(panel.hidden, false, 'the tab is shown');
  assert.equal(r.doc.activeElement, input);
});

test('the route asks the section menu to scroll the open section into view, once, after it is drawn (phone)', async () => {
  const r = rig();
  const asked = [];
  r.deps.scrollNav = (nav, opts) => asked.push([nav.className, typeof opts.win]);
  await R.render(r.pageEl, ['ai'], {}, r.deps);
  assert.deepEqual(asked, [['pps-nav', 'object']]);
});

test('?field= validates against the index; a known field focuses the control; an unknown or malicious field is ignored safely', async () => {
  // Known field (brand.name lives in the index): input.focus should be called after draw
  const focused = [];
  const r = rig({
    load: async () => ({
      render: async (body) => {
        const wrap = r.doc.createElement('div');
        wrap.setAttribute('data-path', 'brand.name');
        const inp = r.doc.createElement('input');
        wrap.append(inp);
        body.append(wrap);
        inp.focus = () => focused.push('brand.name');
        return { destroy() {} };
      },
    }),
  });
  await R.render(r.pageEl, ['brand'], { field: 'brand.name' }, r.deps);
  await tick(); // allow the route's setTimeout(fn, 0) to fire
  assert.ok(focused.includes('brand.name'), 'focusPath must be called for a known field in the index');

  // Unknown path: section still draws, no crash, no prototype pollution
  const r2 = rig();
  await R.render(r2.pageEl, ['brand'], { field: '__proto__.polluted' }, r2.deps);
  assert.equal(r2.drawn[0].name, 'brand');
  assert.equal(({}).polluted, undefined, 'no prototype pollution from ?field=');

  // Completely unknown field also safe and section still draws
  const r3 = rig();
  await R.render(r3.pageEl, ['brand'], { field: 'totally.made.up' }, r3.deps);
  assert.equal(r3.drawn[0].name, 'brand');
});
