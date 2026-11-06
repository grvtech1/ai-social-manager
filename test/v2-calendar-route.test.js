// The Calendar route driven without a browser (wave 4 review, finding 7): after Edit (or Pick topic) the page is read again and the focus goes back to the button
// he used. When Edit made the slot Done or Skipped, or moved it to another week, that button no longer exists: the focus must go to the day he was working on,
// never fall to the page body (a keyboard user would start again from the top). Dependency-free: node built-ins only.
// Run: node --test test/v2-calendar-route.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { render } = await import('../public/v2/features/calendar/calendar.route.js');

const NOW = Date.parse('2026-11-06T12:00:00.000Z'); // a Friday; its week starts Monday 2026-11-02
const slot = (over = {}) => ({ id: 'slot1', date: '2026-11-07', status: 'planned', title: 'Plan title', topic_id: 'topic1', content_id: null, pillar: 'tutorial', ...over });

async function rig({ plan = [slot()], afterEdit = null } = {}) {
  const listeners = {};
  const log = { focused: [], said: [], toasts: [] };
  const win = { addEventListener() {}, removeEventListener() {} };
  const doc = { defaultView: win, documentElement: { dataset: {} }, activeElement: null, body: {}, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
  const page = { ownerDocument: doc, innerHTML: '', setAttribute() {}, contains: () => false, querySelector: () => null, addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } };
  // the elements the route looks up are read back from the markup it painted
  const tags = (attr) => [...page.innerHTML.matchAll(new RegExp(`<(?:button|a)[^>]*\\b${attr}="[^"]*"[^>]*>`, 'g'))].map(([tag]) => {
    const get = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
    const dataset = { day: get('data-day'), slot: get('data-slot'), action: get('data-action'), vid: get('data-vid') };
    return { dataset, getAttribute: (n) => get(n) ?? null, setAttribute() {}, removeAttribute() {}, focus: () => log.focused.push(dataset.day ? `day:${dataset.day}` : `${dataset.action}:${dataset.slot}`) };
  });
  page.querySelectorAll = (sel) => (sel === '[data-day]' ? tags('data-day') : sel === '[data-slot]' ? tags('data-slot') : []);
  let edited = false;
  const deps = {
    api: async () => ({}), now: () => NOW, settings: { publishing: { timezone: 'Asia/Kolkata', postTimes: { youtube: '18:00' } } },
    appData: { load: async () => {}, store: { get: () => ({ snapshot: { videos: [] } }), subscribe: () => () => {} } },
    load: async () => ({ videos: [], plan: edited && afterEdit ? afterEdit : plan, planFailed: false, tz: 'Asia/Kolkata', time: '18:00', settings: null }),
    say: (kind, text) => log.said.push([kind, text]), toast: (text) => log.toasts.push(text), go() {}, win,
    importSheets: async () => ({ openEditSlot: () => ({ closed: Promise.resolve({ ok: true }).then((r) => { edited = true; return r; }) }), openPickTopic: () => ({ closed: Promise.resolve({ ok: false }) }) }),
  };
  await render(page, [], {}, deps);
  const click = async (target) => { for (const fn of listeners.click) await fn({ target, preventDefault() {} }); };
  const press = (slotId, action) => click({ closest: (sel) => (sel === '[data-action]' ? tags('data-slot').find((t) => t.dataset.slot === slotId && t.dataset.action === action) : null) });
  return { page, log, press };
}

test('the page shows the plan slot with its Edit button (the rig reads it back)', async () => {
  const r = await rig();
  assert.match(r.page.innerHTML, /data-slot="slot1"/);
});

test('Edit that leaves the slot where it is: the focus goes back to its Edit button, as before', async () => {
  const r = await rig({ afterEdit: [slot({ title: 'New title' })] });
  await r.press('slot1', 'edit');
  assert.equal(r.log.focused.at(-1), 'edit:slot1');
});

test('Edit that marks the slot Done or Skipped: the slot is gone from the week, and the focus goes to its day, not to the page body', async () => {
  const r = await rig({ afterEdit: [slot({ status: 'done' })] });
  await r.press('slot1', 'edit');
  assert.ok(r.log.focused.length > 0, 'something took the focus');
  assert.equal(r.log.focused.at(-1), 'day:2026-11-07', 'the day he was working on');
});

test('Edit that moves the slot to another week: the focus goes to the day he edited on this page', async () => {
  const r = await rig({ afterEdit: [slot({ date: '2026-11-16' })] });
  await r.press('slot1', 'edit');
  assert.equal(r.log.focused.at(-1), 'day:2026-11-07');
  assert.ok(r.log.toasts.length > 0, 'and it was said');
});
