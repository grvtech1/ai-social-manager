// The faults an independent read of the Ideas screen found, one test each, at the level of the tab controllers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTodayTab } from '../public/v5/features/ideas/today.tab.js';
import { createStorySheet } from '../public/v5/features/ideas/story.sheet.js';
import { el, fakeCtx, field, settle } from './v5-ideas-fake-ctx.mjs';
import { evidence, topic } from './v5-ideas-fixtures.mjs';

test('5: the story found through a pasted link leaves with Later or "Not for me", its Make button too', async () => {
  const found = topic('t9', { title: 'Parrot reads menus aloud', evidenceIds: ['ev-new'] });
  const { ctx, state } = fakeCtx({ 'POST /api/evidence': { id: 'ev-new' }, reload: (s) => { s.data = { ...s.data, topics: [found] }; } });
  const tab = createTodayTab(ctx);
  tab.input(field('paste', 'url', 'https://blog.acme.example/new'));
  tab.submit('paste');
  await settle();
  assert.match(String(tab.extra()), /data-act="make" data-id="t9"/);
  state.hidden = new Set(['t9']);
  assert.doesNotMatch(String(tab.extra()), /data-id="t9"/, 'removed');
  state.hidden = new Set();
  state.laterIds = ['t9'];
  assert.doesNotMatch(String(tab.extra()), /data-id="t9"/, 'kept for later');
});

const sheetWith = (routes, data = {}) => {
  const rig = fakeCtx(routes, data);
  const sheet = createStorySheet(rig.ctx);
  return { ...rig, sheet, markup: () => String(sheet.markup() ?? '') };
};

test('2: a made story that cannot be read is asked for once, says so, and Try again asks again', async () => {
  let fail = true;
  const made = [topic('m1', { status: 'selected' })];
  const { sheet, markup, calls, ctx } = sheetWith({ 'GET /api/topics?status=selected&all=1': () => { if (fail) throw new Error('The database is busy'); return made; } });
  ctx.redraw = () => sheet.markup(); // as the screen does: drawing asks the sheet for its inside again
  sheet.show('m1');
  sheet.markup();
  await settle();
  assert.equal(calls.length, 1, 'no loop');
  assert.match(markup(), /role="alert"[\s\S]*The database is busy/);
  assert.match(markup(), /data-act="made-retry"/);
  fail = false;
  sheet.click('made-retry', el());
  await settle();
  assert.equal(calls.length, 2);
  assert.match(markup(), /Parrot app m1/);
});

test('13: the note he types on a flag stays in its box when the sheet is drawn again', () => {
  const { sheet, markup } = sheetWith({}, { topics: [topic('t1')] });
  sheet.show('t1');
  sheet.click('flag', el({ source: 'ev-t1' }));
  assert.equal(sheet.input(field('flag', 'note', 'The price is <old>')), true);
  assert.match(markup(), />The price is &lt;old&gt;<\/textarea>/);
  sheet.show('t2');
  sheet.show('t1');
  sheet.click('flag', el({ source: 'ev-t1' }));
  assert.doesNotMatch(markup(), /The price is/, 'another story starts with an empty box');
});

test('15: a source flagged on a story that already became a video shows the mark', async () => {
  let status = 'active';
  const made = () => [topic('m1', { status: 'selected', evidence: [evidence('e1', { status })] })];
  const { sheet, markup } = sheetWith({ 'GET /api/topics?status=selected&all=1': made, 'POST /api/evidence/e1/status': () => { status = 'disputed'; return {}; } });
  sheet.show('m1');
  sheet.markup();
  await settle();
  sheet.submit('flag', { dataset: { source: 'e1' }, elements: { note: { value: 'Wrong price' } } });
  await settle();
  assert.match(markup(), /data-act="unflag"/);
});
