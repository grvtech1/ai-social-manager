// UI3 "Your files": a free clip that is still being downloaded when he closes the box. The clip is in his files then, so the
// page is told once it is there; a page he has left is told nothing. The <dialog> is a small stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStockSheet } from '../public/v5/features/files/stock.route.js';

const part = () => ({ innerHTML: '', textContent: '', value: '', focus() {}, contains: () => false, querySelectorAll: () => [], addEventListener(name, fn) { this[`on${name}`] = fn; } });

function rig() {
  const parts = {};
  const at = (key) => { parts[key] ??= part(); return parts[key]; };
  const dialog = {
    ...part(), open: false, showModal() { this.open = true; }, close() { this.open = false; },
    querySelector: (q) => at(q),
  };
  const told = [];
  let come;
  const calls = { stockSearch: async () => [{ id: 7, author: 'A. Maker' }], stockAdd: () => new Promise((ok) => { come = ok; }) };
  const sheet = createStockSheet({ dialog, calls, closed: (news) => told.push(news), doc: { activeElement: null } });
  const press = (selector, el) => dialog.onclick({ target: { closest: (q) => (q === selector ? el : null) } });
  return {
    sheet, told,
    async begin(contentId) {
      sheet.open({ contentId });
      at('#fl-stockq').value = 'paper boat';
      at('form').onsubmit({ preventDefault() {} });
      await new Promise((ok) => setImmediate(ok));
      press('[data-put]', { getAttribute: () => null, dataset: { put: '7' } });
    },
    shut: () => press('[data-stock="close"]', {}),
    async arrive() { come({ id: 'ast_clip', forVideo: true, credit: 'c' }); await new Promise((ok) => setImmediate(ok)); },
  };
}

test('a clip that arrives after he closed the box: the page is told then, for the video the box was opened for', async () => {
  const r = rig();
  await r.begin('cnt_1');
  r.shut();
  assert.deepEqual(r.told, [{ added: [], contentId: 'cnt_1' }], 'nothing was there yet');
  r.sheet.open({ contentId: 'cnt_2' });
  await r.arrive();
  assert.deepEqual(r.told.at(-1), { added: ['ast_clip'], contentId: 'cnt_1' });
});

test('a clip that arrives while the box is open is told once, when he closes it', async () => {
  const r = rig();
  await r.begin('cnt_1');
  await r.arrive();
  assert.deepEqual(r.told, []);
  r.shut();
  assert.deepEqual(r.told, [{ added: ['ast_clip'], contentId: 'cnt_1' }]);
});

test('a page he has left is told nothing', async () => {
  const r = rig();
  await r.begin('');
  r.sheet.destroy();
  await r.arrive();
  assert.deepEqual(r.told, []);
});
