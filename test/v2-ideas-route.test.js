// The Ideas route driven without a browser (wave 4 review, finding 6): a Drop is held for 10 seconds so Undo is real, and the "why drop it?" answer rides on it.
// Once he has picked a reason the box says "Saved: <reason>". Undo must take that line away too, because the idea is back and nothing was dropped.
// Dependency-free: node built-ins only. Run: node --test test/v2-ideas-route.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const { render } = await import('../public/v2/features/ideas/ideas.route.js');
const M = await import('../public/v2/features/ideas/ideas.model.js');

let n = 0;
const topic = () => ({
  id: `t${++n}`, title: `Story ${n}a ${n}b ${n}c ${n}d`, status: 'candidate', score: 0.5 - n / 1000, kind: 'evergreen',
  created_at: '2026-11-05T09:00:00.000Z', updated_at: '2026-11-05T09:00:00.000Z', expires_at: null, demand: {}, breakdown: {}, idea: null,
  evidence: [{ publisher: 'The Verge', title: 'A story', url: 'https://example.com/a', published_at: '2026-11-06T05:00:00.000Z', trust_tier: 'reputable', is_vendor: 0, claims: [] }],
});

async function rig(count = 3) {
  const listeners = {};
  const reasonEl = { html: '', set outerHTML(v) { this.html = String(v); }, get outerHTML() { return this.html; } };
  const win = { addEventListener() {}, removeEventListener() {} };
  const doc = { defaultView: win, documentElement: { dataset: {} }, body: {}, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
  const page = {
    ownerDocument: doc, innerHTML: '', setAttribute() {}, querySelectorAll: () => [],
    querySelector: (sel) => (sel === '#id-reason' ? reasonEl : null),
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
  };
  const log = { api: [], toasts: [], said: [], timers: new Map() };
  let seq = 0;
  const ideas = M.buildIdeas(Array.from({ length: count }, () => topic()), Date.parse('2026-11-06T12:00:00.000Z'));
  const deps = {
    api: async (method, path, body) => { log.api.push([method, path, body ?? null]); return {}; },
    appData: { load: async () => {}, store: { get: () => ({ snapshot: null }), subscribe: () => () => {} } },
    load: async () => ({ ideas, writing: [], workerPaused: false, capped: false }),
    say: (kind, text) => log.said.push([kind, text]),
    toast: (text, opts) => { const t = { text, opts, dismissed: false }; log.toasts.push(t); return { dismiss: () => { t.dismissed = true; } }; },
    win, storage: { getItem: () => null, setItem() {} },
    timers: { setTimeout: (fn, ms) => { seq += 1; log.timers.set(seq, { fn, ms }); return seq; }, clearTimeout: (id) => log.timers.delete(id) },
  };
  await render(page, [], {}, deps);
  const click = async (target) => { for (const fn of listeners.click) await fn({ target, preventDefault() {} }); };
  const action = (name) => ({ closest: (sel) => (sel === '[data-action]' ? { getAttribute: (k) => (k === 'data-action' ? name : null), setAttribute() {}, removeAttribute() {} } : null) });
  const chip = (value) => ({ closest: (sel) => (sel === '[data-reason]' ? { dataset: { reason: value } } : null) });
  return { page, reasonEl, log, ideas, drop: () => click(action('drop')), undo: () => click(action('undo')), choose: (value) => click(chip(value)) };
}

test('Drop asks why; a chosen reason shows "Saved: ..."', async () => {
  const r = await rig();
  await r.drop();
  assert.match(r.page.innerHTML, /data-reason="/, 'the five chips are offered');
  const reason = M.DROP_REASONS[0];
  await r.choose(reason.value);
  assert.match(r.reasonEl.html, /Saved: /, 'the saved line is shown');
});

test('Undo after a reason was chosen takes the "Saved: ..." line away, brings the idea back, and sends nothing', async () => {
  const r = await rig();
  const first = r.ideas[0];
  await r.drop();
  await r.choose(M.DROP_REASONS[0].value);
  assert.match(r.reasonEl.html, /Saved: /);
  await r.undo();
  assert.doesNotMatch(r.page.innerHTML, /Saved: /, 'nothing was dropped, so nothing is saved');
  assert.ok(r.page.innerHTML.includes(first.title), 'the idea is back in the queue');
  assert.deepEqual(r.log.api, [], 'the held drop was cancelled before it reached the server');
  assert.ok(r.log.toasts.some((t) => /Undone/.test(t.text)));
});

test('Undo with no reason chosen yet leaves no reason box content either', async () => {
  const r = await rig();
  await r.drop();
  assert.match(r.page.innerHTML, /data-reason="/);
  await r.undo();
  assert.doesNotMatch(r.page.innerHTML, /data-reason="|Saved: /);
});

test('a reason saved for one idea does not follow a later drop: dropping the next idea asks again', async () => {
  const r = await rig();
  await r.drop();
  await r.choose(M.DROP_REASONS[0].value);
  await r.drop();
  assert.match(r.page.innerHTML, /data-reason="/, 'the second drop asks its own question');
  assert.doesNotMatch(r.page.innerHTML, /Saved: /);
});

test('with no Undo the drop is sent after its window with the chosen reason, and the box goes away with the window (as the browser test expects)', async () => {
  const r = await rig();
  const first = r.ideas[0];
  await r.drop();
  await r.choose(M.DROP_REASONS[0].value);
  assert.deepEqual(r.log.api, [], 'nothing is sent inside the window');
  for (const [id, t] of [...r.log.timers]) { r.log.timers.delete(id); await t.fn(); }
  assert.equal(r.log.api.length, 1);
  assert.equal(r.log.api[0][0], 'POST');
  assert.ok(r.log.api[0][1].includes(`/api/topics/${first.id}/dismiss`));
  assert.deepEqual(r.log.api[0][2], { reason: M.DROP_REASONS[0].value });
  assert.match(r.reasonEl.html, /id="id-reason" hidden/, 'the Saved line leaves with the window');
});
