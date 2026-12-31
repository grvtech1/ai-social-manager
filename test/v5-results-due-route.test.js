// Results (ui=3), the whole page with a stand-in for the screen: "Show all" draws the list again, and the open "where viewers left" panel
// comes back under its row. Made-up data; no network.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document ??= { querySelector: () => null };
const { mount } = await import('../public/v5/features/results/results.route.js');

test('the open line under a video survives "Show all"', async t => {
  const posts = Array.from({ length: 22 }, (_, i) => ({ id: `p${i}`, contentId: `v${i}`, title: `Clip ${i}`, platform: 'youtube', publishedAt: new Date(Date.now() - (i + 4) * 86400000).toISOString(), raw: { views: 10 }, calc: {}, latest: null }));
  t.mock.method(globalThis, 'fetch', async url => {
    const data = String(url).includes('/summary') ? { posts, byTopic: [], byOpening: [] }
      : String(url).includes('/retention') ? { report: null } : String(url).includes('/observations') ? { raw: [], unavailable: [] } : [];
    return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } });
  });
  const slot = { dataset: { whereSlot: 'v0' }, innerHTML: '', querySelector: () => null };
  const opener = { dataset: { where: 'v0' }, setAttribute() {}, focus() {} };
  const parts = new Map();
  const part = id => { if (!parts.has(id)) parts.set(id, { innerHTML: '', focus() {} }); return parts.get(id); };
  const listeners = {};
  const view = { innerHTML: '', busy: true, setAttribute() {}, removeAttribute() { view.busy = false; }, removeEventListener() {},
    addEventListener: (type, fn) => { listeners[type] = fn; }, querySelector: part,
    querySelectorAll: sel => (sel === '[data-where-slot]' ? [slot] : sel === '[data-where]' ? [opener] : []) };
  const stop = mount(view);
  const wait = async done => { for (let i = 0; i < 200 && !done(); i++) await new Promise(r => setTimeout(r, 5)); };
  await wait(() => !view.busy);
  const press = (selector, el) => listeners.click({ target: { closest: s => (s === selector ? el : null) } });
  press('[data-where]', opener);
  await wait(() => slot.innerHTML.includes('res-where-none'));
  assert.ok(slot.innerHTML.includes('res-where-none'));
  slot.innerHTML = ''; // the list is about to be drawn again: its slots are new and empty
  press('[data-more]', {});
  assert.ok(slot.innerHTML.includes('res-where-none'), 'the panel is back');
  stop();
});

test('the address of the reminder opens Results with the form of the waiting numbers; the plain address does not', async t => {
  const rows = [{ postId: 'p1', title: 'A demo video', platform: 'youtube', url: 'https://youtu.be/abc123DEF45', label: '72h', ageHours: 90, missing: ['views'], fields: [{ metric: 'views', label: 'Views' }] }];
  const posts = [{ id: 'p1', contentId: 'v1', title: 'A demo video', platform: 'youtube', publishedAt: new Date(Date.now() - 4 * 86400000).toISOString(), raw: { views: 10 }, calc: {}, latest: null }];
  t.mock.method(globalThis, 'fetch', async url => {
    const data = String(url).includes('/summary') ? { posts, byTopic: [], byOpening: [] } : String(url).includes('/analytics/due') ? rows : String(url).includes('/accounts') ? {} : [];
    return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } });
  });
  for (const [params, open] of [[{ due: '1' }, true], [{}, false]]) {
    const said = { textContent: '', focus() {} };
    const body = { innerHTML: '', querySelector: () => null };
    const due = { querySelector: sel => (sel === '[data-said]' ? said : sel === '[data-body]' ? body : null), addEventListener() {}, scrollIntoView() {} };
    const parts = new Map([['#res-due', due]]);
    const view = { innerHTML: '', setAttribute() {}, removeAttribute() {}, addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [],
      querySelector: id => { if (!parts.has(id)) parts.set(id, { innerHTML: '', focus() {} }); return parts.get(id); } };
    const stop = mount(view, { name: 'results', params });
    for (let i = 0; i < 200 && !String(body.innerHTML).includes('res-due'); i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(String(body.innerHTML).includes('<form'), open, `${JSON.stringify(params)}: ${String(body.innerHTML).slice(0, 80)}`);
    stop();
  }
});
