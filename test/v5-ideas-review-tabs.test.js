// The faults an independent read of the Ideas screen found, one test each, at the level of the tab controllers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTodayTab } from '../public/v5/features/ideas/today.tab.js';
import { fakeCtx, field, settle } from './v5-ideas-fake-ctx.mjs';
import { topic } from './v5-ideas-fixtures.mjs';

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
