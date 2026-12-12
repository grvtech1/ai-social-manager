// Results follow-ups (12 Dec): GET /api/analytics/compare and POST /api/analytics/compare/:id/numbers through the app's own
// router, body reader and error envelope (src/web/api-growth.js), not just the domain functions.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { addTrackedLink } from '../src/analytics/tracked-links.js';
import { parseNumberValues } from '../src/analytics/manual-numbers.js';

const HOUR = 3_600_000;

async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json' };
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

function setup() {
  const db = freshDb('results-compare-api');
  const settings = settingsFor(db);
  const old = new Date(Date.now() - 240 * HOUR).toISOString();
  const yt1 = addTrackedLink(db, { platform: 'youtube', title: 'First short', url: 'https://youtu.be/abc123DEF51', publishedAt: old });
  const yt2 = addTrackedLink(db, { platform: 'youtube', title: 'Second short', url: 'https://youtu.be/abc123DEF52', publishedAt: old });
  const ig = addTrackedLink(db, { platform: 'instagram', title: 'A reel', url: 'https://www.instagram.com/reel/abc123DEF53/', publishedAt: old });
  const router = createRouter();
  registerGrowth(router, { db, secrets: { has: () => false }, getSettings: () => settings, port: 0 });
  const numbers = (id, body) => call(router, 'POST', `/api/analytics/compare/${encodeURIComponent(id)}/numbers`, body);
  return { db, yt1, yt2, ig, get: (url) => call(router, 'GET', url), numbers };
}

const rows = (db) => db.get('SELECT COUNT(*) n FROM metric_observations').n;

test('GET compare: the post list, then a pair, in the app envelope', async () => {
  const f = setup();
  try {
    const list = await f.get('/api/analytics/compare');
    assert.equal(list.status, 200);
    assert.equal(list.body.ok, true);
    assert.deepEqual(list.body.data.posts.map((p) => p.title).sort(), ['A reel', 'First short', 'Second short']);
    const pair = await f.get(`/api/analytics/compare?a=${f.yt1.id}&b=${f.yt2.id}`);
    assert.equal(pair.status, 200);
    assert.deepEqual(pair.body.data.checkIns.map((c) => c.hours), [24, 72, 168]);
    assert.deepEqual(pair.body.data.checkIns[0].a, {}, 'no reading: empty, never 0');
  } finally { f.db.close(); }
});

test('GET compare refuses half a pair, the same post twice, two platforms and an unknown post with plain 4xx', async () => {
  const f = setup();
  try {
    for (const [url, status, words] of [
      [`/api/analytics/compare?a=${f.yt1.id}`, 422, /both posts/],
      [`/api/analytics/compare?b=${f.yt1.id}`, 422, /both posts/],
      [`/api/analytics/compare?a=${f.yt1.id}&b=${f.yt1.id}`, 422, /two different posts/],
      [`/api/analytics/compare?a=${f.yt1.id}&b=${f.ig.id}`, 422, /same platform/],
      [`/api/analytics/compare?a=${f.yt1.id}&b=nope`, 404, /./],
    ]) {
      const r = await f.get(url);
      assert.equal(r.status, status, url);
      assert.equal(r.body.ok, false);
      assert.match(r.body.error.message, words, url);
    }
  } finally { f.db.close(); }
});

test('POST numbers saves a past check-in and returns 201 with the count', async () => {
  const f = setup();
  try {
    const r = await f.numbers(f.yt1.id, { hours: 24, readingAgeHours: 24, values: { shownInFeed: '0', stayedPct: '41.5' } });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.data, { saved: 2 });
    const pair = await f.get(`/api/analytics/compare?a=${f.yt1.id}&b=${f.yt2.id}`);
    assert.equal(pair.body.data.checkIns[0].a.shownInFeed.value, 0, 'a typed 0 is a real 0');
  } finally { f.db.close(); }
});

test('POST numbers: a null, broken or non-object body is a 4xx, never a 500, and nothing is written', async () => {
  const f = setup();
  try {
    for (const body of ['null', '[]', '5', '"text"', '{"hours":', '']) {
      const r = await f.numbers(f.yt1.id, body);
      assert.ok(r.status >= 400 && r.status < 500, `body ${JSON.stringify(body)} gave ${r.status}`);
      assert.equal(r.body.ok, false);
    }
    assert.equal(rows(f.db), 0);
  } finally { f.db.close(); }
});

test('POST numbers: hours and reading age must be numbers, and the message says so', async () => {
  const f = setup();
  try {
    const hours = await f.numbers(f.yt1.id, { hours: '24', readingAgeHours: 24, values: { shownInFeed: 1 } });
    assert.equal(hours.status, 422);
    assert.match(hours.body.error.message, /check-in must be a number/i);
    const age = await f.numbers(f.yt1.id, { hours: 24, readingAgeHours: '24', values: { shownInFeed: 1 } });
    assert.equal(age.status, 422);
    assert.match(age.body.error.message, /hours after posting must be a number/i);
    assert.equal(rows(f.db), 0);
  } finally { f.db.close(); }
});

test('POST numbers: true, false, arrays and objects are not numbers (they used to be saved as 0 or 1)', async () => {
  const f = setup();
  try {
    for (const value of [false, true, [], [5], {}]) {
      const r = await f.numbers(f.yt1.id, { hours: 24, readingAgeHours: 24, values: { shownInFeed: value } });
      assert.equal(r.status, 422, `value ${JSON.stringify(value)}`);
    }
    assert.equal(rows(f.db), 0);
  } finally { f.db.close(); }
});

test('parseNumberValues: built-in object names are unknown numbers, not saved as metrics (security review 12 Dec)', () => {
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    assert.throws(() => parseNumberValues('youtube', JSON.parse(`{"${key}": 5}`)), /Unknown youtube number/, key);
  }
});

test('parseNumberValues takes numbers and number text only', () => {
  assert.deepEqual(parseNumberValues('youtube', { shownInFeed: 5 }), [{ metric: 'shownInFeed', value: 5 }]);
  assert.deepEqual(parseNumberValues('youtube', { shownInFeed: ' 7 ' }), [{ metric: 'shownInFeed', value: 7 }]);
  for (const value of [false, true, [], [5], {}]) {
    assert.throws(() => parseNumberValues('youtube', { shownInFeed: value }), /must be a number/, JSON.stringify(value));
  }
});
