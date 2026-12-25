// The faults an independent read of the Ideas screen found: what the screen says when something is not there, not shown, or not known.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftsTab } from '../public/v5/features/ideas/drafts.tab.js';
import { createChannelsTab, createTrendingTab } from '../public/v5/features/ideas/radar.tab.js';
import { createSourcesTab } from '../public/v5/features/ideas/sources.tab.js';
import { createTodayTab } from '../public/v5/features/ideas/today.tab.js';
import { createTopicsTab } from '../public/v5/features/ideas/topics.tab.js';
import { actionsView } from '../public/v5/features/ideas/cutting.view.js';
import { toastView } from '../public/v5/features/ideas/today.view.js';
import { splitByLane } from '../public/v5/features/ideas/lists.model.js';
import { createShelf } from '../public/v5/features/ideas/shelf.js';
import { el, fakeCtx, fakeClock, field, settle } from './v5-ideas-fake-ctx.mjs';
import { topic } from './v5-ideas-fixtures.mjs';

const off = (id, over) => topic(id, { demand: { fit: { lane: 'off' } }, ...over });

test('6: a Google News link is not put in the paste box; the screen says what to do instead', () => {
  const tab = createTodayTab(fakeCtx().ctx);
  tab.fill('https://news.google.com/rss/articles/CBMiAbc?oc=5');
  assert.doesNotMatch(String(tab.extra()), /news\.google\.com/);
  assert.match(String(tab.extra()), /cannot read a Google News link[\s\S]*paste it here/);
  tab.fill('https://blog.acme.example/a');
  assert.match(String(tab.extra()), /value="https:\/\/blog\.acme\.example\/a"/);
});

const trending = { fetchedAt: '2030-05-10T11:00:00Z', google: { items: [{ query: 'parrot mail app', traffic: '5,000+' }] } };

test('10: "Use this topic" pressed twice makes one topic', async () => {
  const { ctx, calls } = fakeCtx({ 'GET /api/research/trending': trending, 'POST /api/topics': { id: 'n1' } });
  const tab = createTrendingTab(ctx);
  tab.open();
  await settle();
  const title = /data-act="topic" data-title="([^"]+)"/.exec(String(tab.body()))?.[1];
  assert.ok(title, 'the row is there');
  tab.click('topic', el({ title }));
  await settle();
  tab.click('topic', el({ title }));
  await settle();
  assert.equal(calls.filter((c) => c === 'POST /api/topics').length, 1);
  assert.match(String(tab.body()), /data-act="topic"[^>]*disabled/);
});

test('11: the topics off his subjects are kept apart, not lost', () => {
  const { topics, offTopics } = splitByLane([topic('a'), off('b')]);
  assert.deepEqual([topics.map((t) => t.id), offTopics.map((t) => t.id)], [['a'], ['b']]);
});

test('11: a pasted link or a used topic that is off his subjects says it is not on the board, and where to see it', async () => {
  const hiddenOne = off('t9', { evidenceIds: ['ev-new'] });
  const { ctx } = fakeCtx({ 'POST /api/evidence': { id: 'ev-new' }, reload: (s) => { s.data = { ...s.data, topics: [], offTopics: [hiddenOne] }; } });
  const tab = createTodayTab(ctx);
  tab.input(field('paste', 'url', 'https://blog.acme.example/garden'));
  tab.submit('paste');
  await settle();
  assert.match(String(tab.extra()), /not on your board[\s\S]*Show stories off your subjects/);
  const rig = fakeCtx({ 'GET /api/research/trending': trending, 'POST /api/topics': { id: 't9' }, reload: (s) => { s.data = { ...s.data, offTopics: [hiddenOne] }; } });
  const radar = createTrendingTab(rig.ctx);
  radar.open();
  await settle();
  radar.click('topic', el({ title: 'parrot mail app' }));
  await settle();
  assert.match(String(radar.body()), /not on your board/);
});

test('11: All topics can show the ones off his subjects', () => {
  let drawn = '';
  const slot = { set innerHTML(v) { drawn = v; }, get innerHTML() { return drawn; }, contains: () => false, querySelector: () => null, querySelectorAll: () => [], ownerDocument: { activeElement: null } };
  const { ctx } = fakeCtx({}, { topics: [topic('a', { title: 'Parrot app one' })], offTopics: [off('b', { title: 'Garden hose sale' })] });
  const tab = createTopicsTab(ctx);
  const root = { querySelector: (sel) => (sel === '#topic-slot' ? slot : null) };
  tab.after(root);
  assert.match(drawn, /data-act="off"[^>]*aria-pressed="false"[^>]*>Show stories off your subjects \(1\)/);
  assert.doesNotMatch(drawn, /Garden hose sale/);
  tab.click('off', el());
  tab.after(root);
  assert.match(drawn, /aria-pressed="true"[\s\S]*Garden hose sale[\s\S]*Off your subjects|aria-pressed="true"[\s\S]*Off your subjects[\s\S]*Garden hose sale/);
});

test('12: a list that could not be read says so and offers Try again, not an empty or locked screen', async () => {
  for (const [make, path, data, wrong] of [
    [createTrendingTab, '/api/research/trending', {}, /Nothing on your subjects|Not read yet/],
    [createChannelsTab, '/api/competitors', {}, /free YouTube key/],
    [createSourcesTab, '/api/sources', {}, /No sources yet/],
    [createDraftsTab, '/api/ideas/drafts', {}, /Reading your stories|No drafts/],
  ]) {
    let fail = true;
    const { ctx } = fakeCtx({ [`GET ${path}`]: () => { if (fail) throw new Error('The database is busy'); return path === '/api/sources' ? [] : { videos: [], channels: ['@a'], keyConfigured: true, drafts: [] }; } }, data);
    const tab = make(ctx);
    tab.open();
    await settle();
    const markup = () => String(tab.body());
    assert.match(markup(), /role="alert"[\s\S]*The database is busy\.[\s\S]*data-act="reread"/, path);
    assert.doesNotMatch(markup(), wrong, path);
    fail = false;
    assert.equal(tab.click('reread', el()), true, path);
    await settle();
    assert.doesNotMatch(markup(), /data-act="reread"/, path);
  }
});

test('12: All topics with no topics because the read failed offers Try again', () => {
  const { ctx } = fakeCtx({}, { topics: null, error: new Error('The database is busy') });
  assert.match(String(createTopicsTab(ctx).body()), /role="alert"[\s\S]*data-act="retry"/);
});

test('9: a story that already became a video has no Later and no "Not for me"', () => {
  const made = String(actionsView({ id: 'm', videoId: 'v1' }, {}));
  assert.match(made, /href="#\/script\/v1"/);
  assert.doesNotMatch(made, /data-act="(later|nfm)"/);
});

const storage = () => { const kept = new Map(); return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }; };

test('8: a "Not for me" that could not be sent is said on the screen; a lost answer is not stated as fact', async () => {
  for (const [error, words, never] of [
    [Object.assign(new Error('The database is busy'), { status: 500, code: 'db_busy' }), /Could not remove[\s\S]*The database is busy\. It is back on the board/, /may or may not/],
    [Object.assign(new Error('offline'), { status: 0, code: 'offline' }), /answer was lost[\s\S]*may or may not be removed/, /It is back on the board/],
  ]) {
    const timers = fakeClock();
    const shelf = createShelf({ api: async () => { throw error; }, storage: storage(), timers });
    shelf.drop({ id: 't1', title: 'Parrot reads menus' }, 'Old news');
    shelf.flush();
    await settle();
    const { last, failed } = shelf.state();
    const shown = String(toastView(last, failed));
    assert.match(shown, /role="alert"/);
    assert.match(shown, words);
    assert.doesNotMatch(shown, never);
    assert.match(shown, /data-act="fail-close"/);
    shelf.closeFailed();
    assert.equal(shelf.state().failed, null);
  }
});
