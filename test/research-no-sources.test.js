// A research run that reads not one source is not done (limits review, 31 Dec 2026: 5 of 34 December runs read 0 of 30 sources, were marked
// succeeded and were not tried again that day). It waits and tries again like a script without internet, then fails and says why.
// The network is faked: the feed reader's transport and the name lookup.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { transport } from '../src/research/fetch.js';
import { runResearch } from '../src/research/collector.js';
import { createHandlers, MAX_NETWORK_WAITS, NETWORK_WAIT_MS } from '../src/jobs/handlers.js';
import { createWorker } from '../src/jobs/worker.js';
import { enqueue, getJob } from '../src/jobs/queue.js';
import { localDate } from '../src/core/util.js';
import { createRouter } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { researchState } from '../public/v5/features/ideas/lists.model.js';

const QUIET = { info() {}, warn() {}, error() {} };
const FEEDS = ['https://93.184.216.34/one.xml', 'https://93.184.216.34/two.xml'];
const rss = () => new Response(`<?xml version="1.0"?><rss version="2.0"><channel><item><title>OpenAI ships a new model</title><link>https://93.184.216.34/story</link><pubDate>${new Date().toUTCString()}</pubDate><description>AI model.</description></item></channel></rss>`,
  { status: 200, headers: { 'content-type': 'application/xml' } });

/** A database with two feeds; `readable` = the feed addresses that answer. Everything else is unreachable. */
function world(t, { readable = [], sources = FEEDS } = {}) {
  const db = freshDb('no-sources');
  sources.forEach((url, i) => db.run(
    "INSERT INTO sources (id, name, kind, url, publisher, trust_tier, created_at) VALUES (?, ?, 'rss', ?, ?, 'reputable', ?)",
    `src_${i}`, `Feed ${i}`, url, `Publisher ${i}`, new Date().toISOString()));
  const settings = settingsFor(db, { research: { demandProviders: [] }, ai: { freeFallbacks: false } }); // no AI unless a test asks
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  const asked = [];
  t.mock.method(transport, 'get', async (url) => {
    asked.push(String(url));
    if (readable.includes(String(url))) return rss();
    throw new Error('getaddrinfo ENOTFOUND');
  });
  const handlers = createHandlers({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings });
  const queued = () => db.all("SELECT * FROM jobs WHERE type = 'research.run' AND status = 'queued'");
  const run = (payload = {}) => handlers['research.run'](payload, { job: { id: 'job_x' }, log() {} });
  const tries = () => queued().map((j) => JSON.parse(j.payload_json).networkWaits).filter(Boolean);
  const today = localDate(new Date(), settings.publishing.timezone);
  return { db, settings, handlers, queued, run, readable, asked, tries, today };
}
const lastRun = (db) => db.get('SELECT status, error, finished_at FROM research_runs ORDER BY started_at DESC, rowid DESC LIMIT 1');

test('a run that reads no source is a failed run with a plain reason, not a success', async (t) => {
  const { db, settings } = world(t);
  await assert.rejects(runResearch({ db, settings }), (err) => err.code === 'research_no_sources');
  const row = lastRun(db);
  assert.equal(row.status, 'failed');
  assert.equal(row.error, 'None of your 2 sources could be read (check the internet connection)');
  assert.ok(row.finished_at);
});

test('with no connection at all it stops after five addresses: thirty time limits in a row would hold up every other job', async (t) => {
  const many = Array.from({ length: 12 }, (_, i) => `https://93.184.216.34/feed${i}.xml`);
  const off = world(t, { sources: many });
  await assert.rejects(runResearch(off), (err) => err.code === 'research_no_sources');
  assert.equal(off.asked.length, 5);
});

test('sources that are down do not end the run while others may answer', async (t) => {
  const many = Array.from({ length: 12 }, (_, i) => `https://93.184.216.34/feed${i}.xml`);
  const some = world(t, { sources: many, readable: [many[1], many[11]] });
  await runResearch(some);
  assert.equal(some.asked.filter((url) => many.includes(url)).length, 12);
});

test('an address that answers with something unusable is a connection: the other sources are still asked', async (t) => {
  const many = Array.from({ length: 8 }, (_, i) => `https://93.184.216.34/feed${i}.xml`);
  const world8 = world(t, { sources: many, readable: [many[7]] });
  t.mock.method(transport, 'get', async (url) => {
    world8.asked.push(String(url));
    return String(url) === many[7] ? rss() : new Response(null, { status: 302 }) /* a redirect to nowhere */;
  });
  await runResearch(world8);
  assert.equal(world8.asked.filter((url) => many.includes(url)).length, 8);
});

test('with no source read nothing later runs: no Hacker News, no AI', async (t) => {
  const { db, settings, readable, asked } = world(t, { readable: [...FEEDS] });
  await runResearch({ db, settings }); // a story is there, and no AI line has been tried for it (the AI is off here)
  const withAi = settingsFor(db, { ai: { freeFallbacks: true } });
  let calls = 0;
  const call = async () => { calls += 1; throw new Error('no AI in this test'); };

  readable.length = 0;
  asked.length = 0;
  await assert.rejects(runResearch({ db, settings: withAi, call }), (err) => err.code === 'research_no_sources');
  assert.deepEqual(asked, FEEDS, 'only the sources were asked');
  assert.equal(calls, 0);

  readable.push(...FEEDS); // and in a run that reads, both steps do run: the two checks above can fail
  asked.length = 0;
  await runResearch({ db, settings: withAi, call });
  assert.ok(asked.some((url) => url.includes('hacker-news')));
  assert.ok(calls > 0);
});

test('a run that read some sources stays a success', async (t) => {
  const { db, settings } = world(t, { readable: [FEEDS[0]] });
  const out = await runResearch({ db, settings, call: async () => { throw new Error('no AI in this test'); } });
  assert.equal(out.fetchedSources, 1);
  assert.equal(out.failedSources.length, 1);
  assert.equal(lastRun(db).status, 'succeeded');
});

test('with no source switched on, a run ends as before', async (t) => {
  const { db, settings } = world(t, { sources: [] });
  await runResearch({ db, settings });
  assert.equal(lastRun(db).status, 'succeeded');
});

test('the research job waits 3 minutes and tries again when no source could be read', async (t) => {
  const { queued, run, today } = world(t);
  const before = Date.now();
  const out = await run();
  assert.equal(out.networkDeferred, true);
  const [next, ...more] = queued();
  assert.equal(more.length, 0);
  assert.deepEqual(JSON.parse(next.payload_json), { networkWaits: 1, day: today });
  const wait = Date.parse(next.run_after) - before;
  assert.ok(wait >= NETWORK_WAIT_MS && wait < NETWORK_WAIT_MS + 30_000, `waits ${wait} ms`);
  await run({ networkWaits: 0 }); // a second press while offline adds no second wait
  assert.equal(queued().length, 1);
  await run({ networkWaits: 1 });
  assert.deepEqual(queued().map((j) => JSON.parse(j.payload_json).networkWaits), [2], 'one try waits, not one per chain');
});

test('after the last wait the job ends as failed, says why, and queues nothing', async (t) => {
  const { db, handlers, queued } = world(t);
  const job = enqueue(db, { type: 'research.run', payload: { networkWaits: MAX_NETWORK_WAITS }, maxAttempts: 2 });
  const worker = createWorker({ db, handlers, log: QUIET, wait: () => new Promise((r) => setTimeout(r, 5)) });
  worker.start();
  for (let i = 0; i < 400 && getJob(db, job.id).status !== 'failed'; i += 1) await new Promise((r) => setTimeout(r, 10));
  await worker.stop();
  const done = getJob(db, job.id);
  assert.equal(done.status, 'failed');
  assert.match(done.lastError ?? done.last_error, /None of your sources could be read, even after 20 more tries, so no research ran/);
  assert.equal(queued().length, 0);
});

/** Runs the worker until every one of these jobs has ended. */
async function work(db, handlers, jobs) {
  const worker = createWorker({ db, handlers, log: QUIET, wait: () => new Promise((r) => setTimeout(r, 5)) });
  worker.start();
  const ended = () => jobs.every((j) => ['succeeded', 'failed', 'cancelled'].includes(getJob(db, j.id).status));
  for (let i = 0; i < 1000 && !ended(); i += 1) await new Promise((r) => setTimeout(r, 10));
  await worker.stop();
}
const runsMade = (db) => db.get('SELECT COUNT(*) AS n FROM research_runs').n;

test('a run that reads sources ends the waiting try, so the same day is not researched twice', async (t) => {
  const { run, readable, tries } = world(t);
  await run(); // offline: one try waits
  assert.deepEqual(tries(), [1]);
  readable.push(...FEEDS);
  await run(); // his own press, or the next morning's run
  assert.deepEqual(tries(), []);
});

test('a press that reads nothing starts the tries again, and only one waits', async (t) => {
  const { db, run, tries } = world(t);
  enqueue(db, { type: 'research.run', payload: { networkWaits: 7 }, idempotencyKey: 'net:research:7', runAfter: '2099-01-01T00:00:00.000Z' });
  await run();
  assert.deepEqual(tries(), [1]);
});

test('a try left from an earlier day does nothing: that day has its own run', async (t) => {
  const { db, run, tries } = world(t, { readable: [...FEEDS] });
  const out = await run({ networkWaits: 2, day: '2000-01-01' });
  assert.match(out.skipped, /new day/);
  assert.equal(runsMade(db), 0);
  assert.deepEqual(tries(), []);
});

test('a try steps aside while another research run is waiting', async (t) => {
  const { db, run, today } = world(t, { readable: [...FEEDS] });
  enqueue(db, { type: 'research.run', idempotencyKey: 'research:today' });
  const out = await run({ networkWaits: 1, day: today });
  assert.match(out.skipped, /another research run/);
  assert.equal(runsMade(db), 0);
});

test('a leftover try and the new day\'s run in the queue together make one run', async (t) => {
  const { db, handlers } = world(t, { readable: [...FEEDS] });
  const old = enqueue(db, { type: 'research.run', payload: { networkWaits: 3, day: '2000-01-01' }, idempotencyKey: 'net:research:3', runAfter: '2000-01-01T00:00:00.000Z', maxAttempts: 1 });
  const daily = enqueue(db, { type: 'research.run', idempotencyKey: 'research:today' });
  await work(db, handlers, [old, daily]);
  assert.equal(runsMade(db), 1);
});

test('the list of runs says when the waiting try comes, and Ideas reads that as waiting', async (t) => {
  const { db, settings, run, queued, readable } = world(t);
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: {} });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const match = router.match(req.method, url.pathname);
    await match.handler(req, res, match.params, url);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const list = async () => (await (await fetch(`http://127.0.0.1:${server.address().port}/api/research/runs`)).json()).data;

  await run();
  const offline = await list();
  assert.equal(offline[0].retryAt, queued()[0].run_after);
  assert.equal(researchState(offline).state, 'waiting');
  readable.push(...FEEDS);
  await run();
  const back = await list();
  assert.equal(back.filter((r) => r.retryAt).length, 0);
  assert.equal(researchState(back).state, 'done');
});

test('any other failure is passed on as before, with no wait', async (t) => {
  const { db, queued } = world(t);
  const handlers = createHandlers({ db, secrets: null, getSettings: () => null });
  await assert.rejects(handlers['research.run']({}, { job: { id: 'job_y' }, log() {} }), TypeError);
  assert.equal(queued().length, 0);
});
