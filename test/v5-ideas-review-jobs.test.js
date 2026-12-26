// The faults an independent read of the Ideas screen found: work the app does in the background, and answers that go missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftsTab } from '../public/v5/features/ideas/drafts.tab.js';
import { createChannelsTab, createTrendingTab } from '../public/v5/features/ideas/radar.tab.js';
import { el, fakeCtx, field, settle } from './v5-ideas-fake-ctx.mjs';

const jobAt = (status, extra = {}) => ({ job: { id: 'j1', status, ...extra } });
const DRAFTS = { 'GET /api/ideas/drafts': { drafts: [], pool: 3 }, 'POST /api/ideas/refill': { id: 'j1' } };

const draftsTab = async (routes, data) => {
  const rig = fakeCtx({ ...DRAFTS, ...routes }, data);
  const tab = createDraftsTab(rig.ctx);
  tab.open();
  await settle();
  return { ...rig, tab, markup: () => String(tab.body()) };
};

test('3: "Write new ideas" says why nothing was written, not that new ideas are here', async () => {
  for (const [result, words] of [
    [{ skipped: 'No AI provider configured (Setup → AI). Add ideas yourself in Research → Idea inbox.' }, /no AI service is set up/],
    [{ skipped: 'No stored evidence yet: run Research first.' }, /no news stored yet\. Press Look for new stories/],
    [{ skipped: 'Idea pool is healthy (9 unplanned ideas).' }, /Idea pool is healthy/],
    [{ quotaDeferred: true, retryAfter: '2030-05-10T17:00:00Z' }, /no free quota left[\s\S]*in about 5 hours/],
    [{ retryDeferred: true }, /did not answer[\s\S]*10 minutes/],
  ]) {
    const { tab, markup, timers } = await draftsTab({ 'GET /api/jobs/j1': jobAt('succeeded', { result }) });
    tab.click('ask', el());
    await settle();
    await timers.tick(3_000);
    assert.match(markup(), words);
    assert.doesNotMatch(markup(), /New ideas are here/);
    assert.doesNotMatch(markup(), /data-act="ask"[^>]*disabled/);
  }
});

test('7: the app goes on watching "Write new ideas" after another tab was opened and this one again', async () => {
  const { tab, markup, timers } = await draftsTab({ 'GET /api/jobs/j1': jobAt('succeeded', { result: { drafted: [{ ok: true }] } }) });
  tab.click('ask', el());
  await settle();
  tab.close();
  assert.equal(timers.waiting(), 0);
  tab.open();
  await timers.tick(3_000);
  assert.match(markup(), /New ideas are here/);
});

const trendingTab = async (routes) => {
  const rig = fakeCtx({ 'GET /api/research/trending': { fetchedAt: '2030-05-10T11:59:30Z' }, 'POST /api/research/trending/refresh': { id: 'j1' }, ...routes });
  const tab = createTrendingTab(rig.ctx);
  tab.open();
  await settle();
  return { ...rig, tab, markup: () => String(tab.body()) };
};
const looking = /data-act="look"[^>]*disabled/;

test('7: "Look now" on Trending is still watched after another tab was opened and this one again', async () => {
  const { tab, markup, timers } = await trendingTab({ 'GET /api/jobs/j1': jobAt('succeeded') });
  tab.click('look', el());
  await settle();
  tab.close();
  tab.open();
  await timers.tick(4_000);
  assert.doesNotMatch(markup(), looking);
});

test('24: "Look now" ends with the job it started: done at once, failed with its reason', async () => {
  const done = await trendingTab({ 'GET /api/jobs/j1': jobAt('succeeded') });
  done.tab.click('look', el());
  await settle();
  await done.timers.tick(4_000);
  assert.doesNotMatch(done.markup(), looking);
  assert.doesNotMatch(done.markup(), /still running/i);
  assert.equal(done.state.reloads, 1);
  const failed = await trendingTab({ 'GET /api/jobs/j1': jobAt('failed', { last_error: 'Google did not answer' }) });
  failed.tab.click('look', el());
  await settle();
  await failed.timers.tick(4_000);
  assert.match(failed.markup(), /role="alert"[\s\S]*Google did not answer\./);
  assert.doesNotMatch(failed.markup(), looking);
});

test('7: "Look now" on Other channels is still watched after another tab was opened and this one again', async () => {
  const { ctx, timers } = fakeCtx({ 'GET /api/competitors': { videos: [], channels: ['@one'], keyConfigured: true }, 'POST /api/competitors/refresh': { id: 'j1' }, 'GET /api/jobs/j1': jobAt('succeeded') });
  const tab = createChannelsTab(ctx);
  tab.open();
  await settle();
  tab.click('look', el());
  await settle();
  tab.close();
  tab.open();
  await timers.tick(4_000);
  assert.doesNotMatch(String(tab.body()), looking);
});

test('21: a draft that is already gone or approved leaves the list, and says why', async () => {
  let pending = true;
  const { tab, markup } = await draftsTab({
    'GET /api/ideas/drafts': () => ({ pool: 1, drafts: pending ? [{ id: 'd1', status: 'pending', idea: { title: 'Parrot sorts mail' } }] : [] }),
    'POST /api/ideas/drafts/d1/approve': () => { pending = false; throw Object.assign(new Error('This draft is already approved'), { status: 409, code: 'conflict' }); },
  });
  tab.click('approve', el({ id: 'd1' }));
  await settle();
  assert.match(markup(), /already approved/);
  assert.doesNotMatch(markup(), /data-act="approve"/);
});

const OWN = { title: 'Parrot sorts mail', first: 'This parrot sorts your mail.', points: 'It reads the label' };

test('21: a lost answer on "Add this idea" never adds the same idea twice', async () => {
  let added = 0;
  const rig = await draftsTab({
    'POST /api/ideas': () => { added += 1; throw Object.assign(new Error('offline'), { code: 'offline', status: 0 }); },
  });
  const { tab, ctx, state } = rig;
  tab.click('own', el());
  for (const [name, value] of Object.entries(OWN)) tab.input(field('own', name, value));
  tab.submit('own');
  await settle();
  assert.equal(added, 1);
  state.data = { ...state.data, topics: [{ id: 't1', title: OWN.title }] }; // the laptop did take it
  ctx.reloadTopics = async () => {};
  tab.submit('own');
  await settle();
  assert.equal(added, 1, 'not sent again');
  assert.match(rig.markup(), /Added/);
});

test('21: a lost answer that did add the idea is shown as added straight away', async () => {
  const { tab, ctx, state, markup } = await draftsTab({ 'POST /api/ideas': () => { throw Object.assign(new Error('offline'), { code: 'timeout' }); } });
  ctx.reloadTopics = async () => { state.data = { ...state.data, topics: [{ id: 't1', title: OWN.title }] }; };
  tab.click('own', el());
  for (const [name, value] of Object.entries(OWN)) tab.input(field('own', name, value));
  tab.submit('own');
  await settle();
  assert.match(markup(), /Added/);
});
