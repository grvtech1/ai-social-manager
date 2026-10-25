// TDD: fetchHnTopStories fetches from HN Firebase API and returns story items.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchHnTopStories } from '../src/research/radar.js';

// Minimal safeFetch-compatible mock
function mockFetch(responses) {
  const calls = [];
  return {
    fetch: async (url, opts) => {
      calls.push(url);
      const r = responses[url];
      if (!r) return { ok: false, status: 404, text: '' };
      return { ok: true, status: 200, text: typeof r === 'string' ? r : JSON.stringify(r) };
    },
    calls,
  };
}

const FIREBASE_TOP = 'https://hacker-news.firebaseio.com/v0/topstories.json';

test('fetchHnTopStories: returns story items with url', async () => {
  const { fetch, calls } = mockFetch({
    [FIREBASE_TOP]: [101, 102, 103],
    'https://hacker-news.firebaseio.com/v0/item/101.json': {
      id: 101, type: 'story', title: 'PHP2Shell CVE-2026-109618 affects 70% of PHP sites',
      url: 'https://krebsonsecurity.com/2026/10/php2shell', score: 1200, time: 1729840000, by: 'ksec',
    },
    'https://hacker-news.firebaseio.com/v0/item/102.json': {
      id: 102, type: 'story', title: 'NorForge AI agents hacked 100+ companies',
      url: 'https://reuters.com/tech/norforge', score: 900, time: 1729840100, by: 'newsbot',
    },
    'https://hacker-news.firebaseio.com/v0/item/103.json': {
      id: 103, type: 'comment', title: 'Re: PHP article',
      url: null, score: 0, time: 1729840200, by: 'commenter',
    },
  });

  const items = await fetchHnTopStories(fetch, { count: 3 });

  assert.ok(Array.isArray(items), 'returns array');
  assert.equal(items.length, 2, 'only story type with url included (not the comment)');
  assert.equal(items[0].id, 101);
  assert.equal(items[0].score, 1200);
  assert.ok(items[0].url.includes('krebsonsecurity'), 'url preserved');
  assert.ok(calls.includes(FIREBASE_TOP), 'fetched top stories list');
});

test('fetchHnTopStories: returns [] when Firebase API fails', async () => {
  const { fetch } = mockFetch({}); // empty → all 404
  const items = await fetchHnTopStories(fetch, { count: 5 });
  assert.deepEqual(items, [], 'returns empty array on network failure');
});

test('fetchHnTopStories: gracefully skips items that fail to fetch', async () => {
  const { fetch } = mockFetch({
    [FIREBASE_TOP]: [201, 202],
    'https://hacker-news.firebaseio.com/v0/item/201.json': {
      id: 201, type: 'story', title: 'Capcom breach confirmed',
      url: 'https://bleepingcomputer.com/capcom', score: 520, time: 1729840000, by: 'bleep',
    },
    // item/202.json → 404 (missing), should be skipped
  });

  const items = await fetchHnTopStories(fetch, { count: 2 });
  assert.equal(items.length, 1, 'only successfully fetched story items returned');
  assert.equal(items[0].id, 201);
});

test('fetchHnTopStories: never fetches more than 30 items', async () => {
  const ids = Array.from({ length: 100 }, (_, i) => 300 + i);
  const responses = { [FIREBASE_TOP]: ids };
  for (const id of ids.slice(0, 30)) {
    responses[`https://hacker-news.firebaseio.com/v0/item/${id}.json`] = {
      id, type: 'story', title: `Story ${id}`, url: `https://example.com/${id}`, score: 10, time: 1729840000, by: 'x',
    };
  }
  const { fetch, calls } = mockFetch(responses);
  await fetchHnTopStories(fetch, { count: 100 });
  const itemCalls = calls.filter((c) => c.includes('/item/'));
  assert.ok(itemCalls.length <= 30, `should not fetch more than 30 items, fetched ${itemCalls.length}`);
});
