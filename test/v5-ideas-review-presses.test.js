// The smaller faults an independent read of the Ideas screen found: focus, double presses, leaving the page, and a reason nobody measured.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransport } from '../public/v2/core/request.js';
import { actionsView } from '../public/v5/features/ideas/cutting.view.js';
import { createDraftsTab } from '../public/v5/features/ideas/drafts.tab.js';
import { draftsView } from '../public/v5/features/ideas/drafts.view.js';
import { topicListView } from '../public/v5/features/ideas/topics.view.js';
import { laterView } from '../public/v5/features/ideas/later.view.js';
import { sidesOf } from '../public/v5/features/ideas/score.model.js';
import { createShelf } from '../public/v5/features/ideas/shelf.js';
import { toStory } from '../public/v5/features/ideas/story.model.js';
import { el, fakeClock, fakeCtx, settle } from './v5-ideas-fake-ctx.mjs';
import { NOW, topic } from './v5-ideas-fixtures.mjs';

const story = toStory(topic('t1'), { now: NOW });

test('18: a button that waits keeps the focus (it is aria-disabled, not disabled)', () => {
  const busy = [
    String(actionsView(story, { making: 't1' })),
    String(draftsView({ drafts: [{ id: 'd1', status: 'pending', idea: { title: 'x' } }] }, { asking: true, busy: 'd1' })),
  ];
  for (const markup of busy) {
    assert.match(markup, /aria-disabled="true"/);
    assert.doesNotMatch(markup, /\sdisabled[\s>]/);
  }
});

test('18: a row he can drop is one the focus can move to', () => {
  for (const markup of [String(topicListView([story], {})), String(laterView([story], {}))]) {
    assert.match(markup, /<li [^>]*data-story="t1"[^>]*tabindex="-1"/);
  }
});

const twoDrafts = { pool: 0, drafts: ['d1', 'd2'].map((id) => ({ id, status: 'pending', idea: { title: `Idea ${id}` } })) };

test('19: the second tap of a double click does not approve the draft that slid into place; the focus moves on', async () => {
  const left = [...twoDrafts.drafts];
  const approve = (id) => () => { left.splice(left.findIndex((d) => d.id === id), 1); return {}; };
  const { ctx, calls } = fakeCtx({ 'GET /api/ideas/drafts': () => ({ pool: 0, drafts: [...left] }), 'POST /api/ideas/drafts/d1/approve': approve('d1'), 'POST /api/ideas/drafts/d2/approve': approve('d2') });
  const focused = [];
  ctx.focus = (key) => focused.push(key);
  const tab = createDraftsTab(ctx);
  tab.open();
  await settle();
  tab.click('approve', el({ id: 'd1' }));
  await settle();
  tab.click('approve', el({ id: 'd2' }));
  await settle();
  assert.equal(calls.filter((c) => c.endsWith('/approve')).length, 1);
  assert.equal(focused.at(-1), 'approve:d2');
});

test('20: leaving the page sends a waiting "Not for me" so that the browser finishes it', async () => {
  const sent = [];
  const shelf = createShelf({ api: async (...args) => { sent.push(args); return {}; }, storage: null, timers: fakeClock() });
  shelf.drop({ id: 't1', title: 'x' }, 'Old news');
  shelf.flush({ keepalive: true });
  await settle();
  assert.deepEqual(sent[0][3], { keepalive: true });
  let got = null;
  const transport = createTransport({ ApiError: Error, send: async (path, opts) => { got = opts; return { ok: true, status: 200, json: async () => ({ ok: true, data: {} }) }; } });
  await transport('POST', '/api/topics/t1/dismiss', {}, { keepalive: true });
  assert.equal(got.keepalive, true);
  await transport('POST', '/api/topics/t1/dismiss', {});
  assert.equal('keepalive' in got, false);
});

test('22: a demand nobody looked up is no reason against a story', () => {
  const none = { demand: { value: 0, weight: 0.12, reason: 'no demand signal available — editorial recommendation only' } };
  const low = { demand: { value: 0.1, weight: 0.12, reason: 'Hacker News: 1 points, 0 comments in matching stories' } };
  assert.deepEqual(sidesOf(none).con, []);
  assert.deepEqual(sidesOf(low).con, ['demand']);
});
