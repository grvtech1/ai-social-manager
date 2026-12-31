// A research run that reads not one source is not done (limits review, 31 Dec 2026: 5 of 34 December runs read 0 of 30 sources, were marked
// succeeded and were not tried again that day). It waits and tries again like a script without internet, then fails and says why.
// The network is faked: the feed reader's transport and the name lookup.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { freshDb, settingsFor } from './helpers.js';
import { transport } from '../src/research/fetch.js';
import { runResearch } from '../src/research/collector.js';
import { createHandlers, MAX_NETWORK_WAITS, NETWORK_WAIT_MS } from '../src/jobs/handlers.js';
import { createWorker } from '../src/jobs/worker.js';
import { enqueue, getJob } from '../src/jobs/queue.js';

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
  const settings = settingsFor(db, { research: { demandProviders: [] } });
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  t.mock.method(transport, 'get', async (url) => {
    if (readable.includes(String(url))) return rss();
    throw new Error('getaddrinfo ENOTFOUND');
  });
  const handlers = createHandlers({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings });
  const queued = () => db.all("SELECT * FROM jobs WHERE type = 'research.run' AND status = 'queued'");
  const run = (payload = {}) => handlers['research.run'](payload, { job: { id: 'job_x' }, log() {} });
  return { db, settings, handlers, queued, run };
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
  const { queued, run } = world(t);
  const before = Date.now();
  const out = await run();
  assert.equal(out.networkDeferred, true);
  const [next, ...more] = queued();
  assert.equal(more.length, 0);
  assert.deepEqual(JSON.parse(next.payload_json), { networkWaits: 1 });
  const wait = Date.parse(next.run_after) - before;
  assert.ok(wait >= NETWORK_WAIT_MS && wait < NETWORK_WAIT_MS + 30_000, `waits ${wait} ms`);
  await run({ networkWaits: 0 }); // a second press while offline adds no second wait
  assert.equal(queued().length, 1);
  await run({ networkWaits: 1 });
  assert.deepEqual(queued().map((j) => JSON.parse(j.payload_json).networkWaits).sort(), [1, 2]);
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

test('any other failure is passed on as before, with no wait', async (t) => {
  const { db, queued } = world(t);
  const handlers = createHandlers({ db, secrets: null, getSettings: () => null });
  await assert.rejects(handlers['research.run']({}, { job: { id: 'job_y' }, log() {} }), TypeError);
  assert.equal(queued().length, 0);
});
