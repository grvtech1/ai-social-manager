// 12 Nov 2026: when THIS PC has no internet (just woke up, wifi not back), every AI leg fails with "fetch failed". That is not a provider
// fault: the circuits must stay closed (they used to open for 15 minutes on all four legs, so the retry 30 s later saw only "skipped for
// now" and the script job failed), and the script job must wait a few minutes and try again instead of failing after 2 attempts.
// fetch and clocks are mocked: NO network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';
import { structuredCall } from '../src/ai/llm.js';
import { resetAllCircuits, shouldSkip, isProviderFault } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { deferForNetwork } from '../src/jobs/handlers.js';
import { fakeSecrets, busy, ok, routedFetch } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const ORDER = ['gemini', 'openrouter', 'groq', 'cloudflare'];
const KEYS_SET = ['gemini_api_key', 'openrouter_api_key', 'groq_api_key'];
const netErr = (code = 'ENOTFOUND') => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`getaddrinfo ${code}`), { code }) });

const callOnce = (db, secrets, over = {}) => {
  const base = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ORDER } });
  const settings = { ...base, ai: { ...base.ai, taskProviders: {} } };
  return structuredCall({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'net.down.test.v1', ...over });
};

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('a fetch that dies on DNS / connection is an IntegrationError marked details.network; a timeout is not', async (t) => {
  for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH']) {
    t.mock.method(globalThis, 'fetch', async () => { throw netErr(code); });
    await assert.rejects(openaiCompatibleStructured({ baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k', model: 'm', system: 's', user: 'u', schema, timeoutMs: 5000 }),
      (err) => err.details?.network === true && err.retryable === true, code);
    t.mock.restoreAll();
  }
  t.mock.method(globalThis, 'fetch', async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); });
  await assert.rejects(openaiCompatibleStructured({ baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k', model: 'm', system: 's', user: 'u', schema, timeoutMs: 5000 }),
    (err) => err.details?.network !== true && /timeout/.test(err.message));
});

test('isProviderFault: a local network failure is not counted against a provider; a 503 still is', () => {
  const net = Object.assign(new Error('x'), { code: 'integration_error', retryable: true, details: { network: true } });
  const five = Object.assign(new Error('x'), { code: 'integration_error', retryable: true, status: 503 });
  assert.equal(isProviderFault(net), false);
  assert.equal(isProviderFault(five), true);
});

test('no internet: every leg fails -> the error says network, and repeated calls do NOT open any circuit', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', async () => { throw netErr(); });
  for (let i = 0; i < 4; i += 1) {
    await assert.rejects(callOnce(db, fakeSecrets(KEYS_SET)), (err) => err.details?.network === true);
  }
  for (const id of ORDER) assert.equal(shouldSkip(id), false, `${id} circuit stays closed`);
});

test('mixed failures (one provider answers 503) are NOT reported as a network outage', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy]]);
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (String(url).includes('generativelanguage')) return fetch(url, opts);
    throw netErr();
  });
  await assert.rejects(callOnce(db, fakeSecrets(KEYS_SET)), (err) => err.details?.network !== true);
});

test('when the internet comes back the next call answers at once (no 15-minute "skipped for now")', async (t) => {
  const db = freshDb();
  let up = false;
  const good = routedFetch([['api.groq.com', ok('openai/gpt-oss-120b')], ['generativelanguage.googleapis.com', busy], ['openrouter.ai', busy]]);
  t.mock.method(globalThis, 'fetch', async (url, opts) => { if (!up) throw netErr(); return good(url, opts); });
  for (let i = 0; i < 3; i += 1) await assert.rejects(callOnce(db, fakeSecrets(KEYS_SET)));
  up = true;
  const res = await callOnce(db, fakeSecrets(KEYS_SET));
  assert.equal(res.provider, 'groq');
});

function item(db, id) {
  db.run("INSERT INTO content_items (id, title, series, pillar, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Test', 'main', 'edu', 'hi', 'researched', '[]', datetime('now'), datetime('now'))", id);
}

test('deferForNetwork: says there is no internet, retries in about 3 minutes, counts the waits', () => {
  const db = freshDb();
  item(db, 'cnt_net_1');
  const before = Date.now();
  const r = deferForNetwork(db, 'cnt_net_1', { networkWaits: 0, instructions: null, chain: true });
  assert.equal(r.networkDeferred, true);
  const wait = new Date(r.retryAt).getTime() - before;
  assert.ok(wait >= 2.9 * 60_000 && wait <= 3.2 * 60_000, `about 3 minutes, got ${wait} ms`);
  const row = db.get('SELECT state_reason FROM content_items WHERE id = ?', 'cnt_net_1');
  assert.match(row.state_reason, /internet/i);
  const job = db.get("SELECT payload_json, run_after, max_attempts FROM jobs WHERE type = 'content.script' ORDER BY created_at DESC LIMIT 1");
  assert.equal(JSON.parse(job.payload_json).networkWaits, 1);
  assert.equal(JSON.parse(job.payload_json).contentId, 'cnt_net_1');
  assert.equal(job.max_attempts, 1);
});

test('deferForNetwork: after 20 waits (about an hour) it stops and fails honestly instead of waiting for ever', () => {
  const db = freshDb();
  item(db, 'cnt_net_2');
  assert.throws(() => deferForNetwork(db, 'cnt_net_2', { networkWaits: 20, instructions: null, chain: true }), (err) => err.code === 'ai_network_down' && err.retryable === false && /internet/i.test(err.message));
  assert.doesNotThrow(() => deferForNetwork(db, 'cnt_net_2', { networkWaits: 19, instructions: null, chain: true }));
});
