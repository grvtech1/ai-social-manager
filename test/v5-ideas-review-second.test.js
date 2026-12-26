// A second independent read, of the fixes themselves: what they broke or still left open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from '../public/v5/features/ideas/board.model.js';
import { createDraftsTab } from '../public/v5/features/ideas/drafts.tab.js';
import { createStorySheet } from '../public/v5/features/ideas/story.sheet.js';
import { createTodayTab } from '../public/v5/features/ideas/today.tab.js';
import { createTopicsTab } from '../public/v5/features/ideas/topics.tab.js';
import { keepCaret } from '../public/v5/features/ideas/typing.js';
import { el, fakeCtx, field, settle } from './v5-ideas-fake-ctx.mjs';
import { NOW, topic } from './v5-ideas-fixtures.mjs';

test('a story off his subjects that he keeps for Later is in Later, and never on the board', () => {
  const off = topic('off', { demand: { fit: { lane: 'off' } } });
  const board = buildBoard([topic('a')], { now: NOW, laterIds: ['off'], offTopics: [off] });
  assert.deepEqual(board.later.map((s) => s.id), ['off']);
  assert.deepEqual(board.order, ['a']);
});

test('a focused button stays focused when the screen is drawn again', () => {
  const button = () => ({ matches: () => false, getAttribute: () => 'paste:go', focus() { doc.activeElement = this; } });
  let now = button();
  const doc = { activeElement: now, querySelector: () => now };
  keepCaret(doc, () => { now = button(); doc.activeElement = null; });
  assert.equal(doc.activeElement, now);
});

test('a lost answer is not "added" because an older topic has the same title', async () => {
  const same = { id: 't0', title: 'Parrot sorts mail' };
  const { ctx } = fakeCtx({ 'GET /api/ideas/drafts': { drafts: [], pool: 0 }, 'POST /api/ideas': () => { throw Object.assign(new Error('offline'), { code: 'offline' }); } }, { topics: [same] });
  const tab = createDraftsTab(ctx);
  tab.open();
  await settle();
  for (const [name, value] of [['title', 'Parrot sorts mail'], ['first', 'This parrot sorts your mail.']]) tab.input(field('own', name, value));
  const submit = async () => { tab.submit('own'); await settle(); };
  await submit();
  await submit();
  assert.equal(ctx.data().topics.length, 1);
  let drawn = '';
  const slot = { set innerHTML(v) { drawn = v; }, get innerHTML() { return drawn; }, contains: () => false, querySelector: () => null, querySelectorAll: () => [], ownerDocument: { activeElement: null } };
  tab.after({ querySelector: () => slot });
  assert.match(drawn, /answer was lost/);
  assert.match(drawn, /value="Parrot sorts mail"/, 'what he typed is still there');
});

test('"Read its news first" does not restart the paste box while a link is being read', async () => {
  let answer;
  const { ctx, calls } = fakeCtx({ 'POST /api/evidence': () => new Promise((resolve) => { answer = resolve; }) });
  const tab = createTodayTab(ctx);
  tab.input(field('paste', 'url', 'https://blog.acme.example/one'));
  tab.submit('paste');
  await settle();
  tab.fill('https://blog.acme.example/two');
  tab.submit('paste');
  await settle();
  assert.equal(calls.filter((c) => c === 'POST /api/evidence').length, 1);
  assert.match(String(tab.extra()), /value="https:\/\/blog\.acme\.example\/one"/);
  answer({ id: 'e' });
});

test('a flag that answers late leaves the note he types on another story alone', async () => {
  let answer;
  const { ctx, said } = fakeCtx({ 'POST /api/evidence/ev-t1/status': () => new Promise((resolve) => { answer = resolve; }) }, { topics: [topic('t1'), topic('t2')] });
  const sheet = createStorySheet(ctx);
  sheet.show('t1');
  sheet.submit('flag', { dataset: { source: 'ev-t1' }, elements: { note: { value: 'Wrong' } } });
  sheet.show('t2');
  sheet.click('flag', el({ source: 'ev-t2' }));
  sheet.input(field('flag', 'note', 'Half typed'));
  answer({});
  await settle();
  assert.match(String(sheet.markup()), />Half typed<\/textarea>/);
  assert.equal(said.length, 1, 'the first flag is still announced');
});

test('17: All topics says when the server cut the list at 200, the ones off his subjects counted in', () => {
  let drawn = '';
  const slot = { set innerHTML(v) { drawn = v; }, get innerHTML() { return drawn; }, contains: () => false, querySelector: () => null, querySelectorAll: () => [], ownerDocument: { activeElement: null } };
  const many = (n, over) => Array.from({ length: n }, (_, i) => topic(`${over ? 'o' : 'k'}${i}`, over));
  const { ctx } = fakeCtx({}, { topics: many(150), offTopics: many(50, { demand: { fit: { lane: 'off' } } }) });
  createTopicsTab(ctx).after({ querySelector: (sel) => (sel === '#topic-slot' ? slot : null) });
  assert.match(drawn, /Only the 200 strongest topics are read/);
});
