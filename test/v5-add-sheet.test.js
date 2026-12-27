// The shared part on a sheet of its own (public/v5/features/add/add.sheet.js): Takes and Record open it by a press for a video that is there. It goes
// when his videos are saved or he closes it; with files on their way he is asked first. Stand-ins only: no DOM, no network.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document ??= { querySelector: () => null }; // the app's api looks for the page's own tag when it loads
const { createAddSheet, sheetView } = await import('../public/v5/features/add/add.sheet.js');

const settle = () => new Promise((r) => setTimeout(r, 0));

function rig({ onWay = 0, answer = true, last = null } = {}) {
  const log = [];
  const press = {};
  const slot = { innerHTML: '', textContent: '', querySelector: (q) => ({ q, focus: () => log.push(['focus', q]) }), addEventListener: (type, handler) => { press[type] = handler; } };
  const part = { count: () => onWay, last: () => last, ask: async (n) => { log.push(['ask', n]); return answer; }, destroy: () => log.push(['gone']) };
  let made = null;
  const sheet = createAddSheet({ slot, video: 'cnt_1', back: '#/takes/cnt_1', close: 'Close', done: (last) => log.push(['done', last?.text ?? null]), moved: (open) => log.push(['open', open]), make: (opts) => { made = opts; return part; } });
  return { log, slot, sheet, made: () => made, close: async () => { press.click({ target: { closest: (q) => q === '[data-add-close]' } }); await settle(); } };
}

test('a press opens it once, for this video, and the keyboard goes to its title', () => {
  const r = rig();
  r.sheet.open();
  r.sheet.open();
  assert.deepEqual([r.made().video, r.made().back], ['cnt_1', '#/takes/cnt_1']);
  assert.deepEqual(r.log, [['open', true], ['focus', 'h2']]);
  assert.match(String(sheetView('Close')), /<h2 id="add-own-h" tabindex="-1">Add videos you filmed<\/h2><button type="button" class="btn sm" data-add-close>Close<\/button>.*data-part/s);
});

test('his videos are saved: the sheet goes first, then the page hears what the app said', () => {
  const r = rig();
  r.sheet.open();
  r.made().done({ id: 'cnt_1', last: { state: 'queued', text: 'In about 2 minutes.' } });
  assert.deepEqual(r.log.slice(2), [['gone'], ['open', false], ['done', 'In about 2 minutes.']]);
  assert.equal(r.sheet.count(), 0);
});

test('closing it: at once when nothing is on its way, else he is asked and may stay; the page then shows what was saved before', async () => {
  const calm = rig();
  calm.sheet.open();
  await calm.close();
  assert.deepEqual(calm.log.slice(2), [['gone'], ['open', false], ['done', null]]);
  const some = rig({ last: { state: 'queued', text: 'In about 2 minutes.' } });
  some.sheet.open();
  await some.close();
  assert.deepEqual(some.log.at(-1), ['done', 'In about 2 minutes.'], 'one of them could not be saved, and he goes on without it');
  const stays = rig({ onWay: 2, answer: false });
  stays.sheet.open();
  await stays.close();
  assert.deepEqual(stays.log.slice(2), [['ask', 2]]);
  assert.equal(stays.sheet.count(), 2);
  stays.sheet.close(); // the page itself is left
  assert.deepEqual(stays.log.slice(3), [['gone'], ['open', false]]);
});
