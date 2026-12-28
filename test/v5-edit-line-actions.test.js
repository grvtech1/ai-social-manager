// UI3 step 8, review: the sentence tools (public/v5/features/edit/edit.line-actions.js) on a stand-in page. The focus stays inside the tools when a press switches
// them off for a moment, and a refused Accept or Use this take keeps the offers on screen so he can press the same one again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLineActions } from '../public/v5/features/edit/edit.line-actions.js';

const LINE = { id: 'l1', status: 'kept', takeId: 'tk', start: 0, end: 2 };

function page(over = {}) {
  const saved = globalThis.document;
  const doc = { activeElement: null };
  globalThis.document = doc;
  const focused = [];
  const slot = {
    markup: '', attrs: {}, name: 'slot',
    set innerHTML(v) { this.markup = String(v); },
    get innerHTML() { return this.markup; },
    contains: (el) => el === slot || Boolean(el?.inSlot),
    setAttribute(k, v) { this.attrs[k] = v; },
    focus() { focused.push('slot'); doc.activeElement = slot; },
    // the tools in the markup, as the real page would find them: a disabled one cannot take focus
    querySelector(sel) {
      const m = /^\[data-line-action="(\w+)"\](?:\[data-choice="([\w-]+)"\])?(:not\(\[disabled\]\))?$/.exec(sel);
      if (sel === '[data-line-action]:not([disabled])') {
        const first = /data-line-action="(\w+)"(?![^>]*disabled)/.exec(slot.markup);
        return first ? { dataset: { lineAction: first[1] }, inSlot: true, focus() { focused.push(first[1]); } } : null;
      }
      if (!m) return null;
      const tag = new RegExp(`<button[^>]*data-line-action="${m[1]}"${m[2] ? `[^>]*data-choice="${m[2]}"` : ''}[^>]*>`).exec(slot.markup);
      if (!tag) return null;
      const disabled = /\sdisabled/.test(tag[0]);
      if (m[3] && disabled) return null;
      return { disabled, dataset: { lineAction: m[1], choice: m[2] }, inSlot: true, focus() { if (!disabled) { focused.push(m[1]); doc.activeElement = { dataset: { lineAction: m[1], choice: m[2] }, inSlot: true }; } } };
    },
  };
  const state = { recording: true, pkg: { takePlan: { lines: [LINE] } }, draft: { rev: 2, stale: false, history: [] }, raw: { takes: { takes: [] } } };
  const tasks = [];
  const saves = [];
  const abort = new AbortController();
  const actions = createLineActions({
    getState: () => state, select: (sel) => (sel === '#e-line-actions' ? slot : null),
    request: over.request ?? (async () => ({})), save: (d) => saves.push(d), queue: (task) => { tasks.push(task); return task; },
    stopMain() {}, signal: abort.signal, root: null,
  });
  return { actions, slot, doc, focused, tasks, saves, state, done: () => { globalThis.document = saved; abort.abort(); } };
}

test('pressing a tool by keyboard keeps the focus in the tools while they are switched off, and on the same tool after the answer', async (t) => {
  const p = page({ request: async () => ({ candidates: [] }) });
  t.after(p.done);
  p.actions.draw();
  p.doc.activeElement = { dataset: { lineAction: 'compare' }, inSlot: true };
  p.actions.click({ lineAction: 'compare' }); // draws with the tools off
  assert.ok(p.focused.length > 0 && !p.focused.includes('compare'), 'the off tool cannot take focus');
  assert.equal(p.focused.at(-1), 'slot', 'the tools\' own container has it, never the page');
  assert.equal(p.slot.attrs.tabindex, '-1');
  await p.tasks[0]();
  assert.equal(p.focused.at(-1), 'compare', 'back on the same tool once it is on again');
});

test('a refused Use this take keeps the offers on screen, with the reason, so the same press can be tried again', async (t) => {
  let n = 0;
  const p = page({ request: async (step) => { if (step === 'compare') return { candidates: [{ id: 'c1', takeId: 'tk', start: 0, end: 1, text: 'one' }, { id: 'c2', takeId: 'tk', start: 1, end: 2, text: 'two' }] }; n += 1; throw Object.assign(new Error('The draft is full'), { status: 422 }); } });
  t.after(p.done);
  p.actions.draw();
  p.actions.click({ lineAction: 'compare' });
  await p.tasks[0]();
  assert.match(p.slot.innerHTML, /data-choice="c1"/, 'the offers are shown');
  p.actions.click({ lineAction: 'lock', choice: 'c1' });
  await assert.rejects(p.tasks[1]());
  assert.equal(n, 1);
  assert.match(p.slot.innerHTML, /data-line-action="lock" data-choice="c1"/, 'the same Use this take is still there');
  assert.match(p.slot.innerHTML, /The draft is full/);
});

test('each press names what it changes, for the red line of a refused one', async (t) => {
  const command = { type: 'words.cut', takeId: 'tk', ranges: [{ firstWord: 3, lastWord: 3 }], cut: true };
  const p = page({ request: async (step) => (step === 'compare' ? { candidates: [{ id: 'c1', takeId: 'tk', firstWord: 0, lastWord: 4, start: 0, end: 1, text: 'one' }] } : step === 'suggest' ? [{ id: 's1', text: 'x', why: 'y', command }] : { rev: 2 }) });
  t.after(p.done);
  p.actions.draw();
  const sent = [];
  const press = async (dataset) => { p.actions.click(dataset); await p.tasks.at(-1)((c) => { sent.push(c); return c; }); };
  await press({ lineAction: 'compare' });
  sent.length = 0;
  await press({ lineAction: 'lock', choice: 'c1' });
  await press({ lineAction: 'suggest' });
  await press({ lineAction: 'apply', choice: 's1' });
  await press({ lineAction: 'undo', choice: 'h1' });
  assert.deepEqual(sent.filter((c) => !/suggest/.test(c.type)), [{ type: 'line.take', lineId: LINE.id, takeId: 'tk', firstWord: 0, lastWord: 4 }, command, { type: 'line.undo', id: 'h1' }]);
});

test('offers that are really out of date (409) are put away, and he is told to ask again', async (t) => {
  const p = page({ request: async (step) => { if (step === 'compare') return { candidates: [{ id: 'c1', takeId: 'tk', start: 0, end: 1, text: 'one' }, { id: 'c2', takeId: 'tk', start: 1, end: 2, text: 'two' }] }; throw Object.assign(new Error('changed'), { status: 409 }); } });
  t.after(p.done);
  p.actions.draw();
  p.actions.click({ lineAction: 'compare' });
  await p.tasks[0]();
  p.actions.click({ lineAction: 'lock', choice: 'c1' });
  await assert.rejects(p.tasks[1]());
  assert.doesNotMatch(p.slot.innerHTML, /data-choice="c1"/);
  assert.match(p.slot.innerHTML, /Press Suggest cuts or Compare takes again/);
});
