// "AI muqabla" engine: the same prompt to each eligible free AI, blind labels, objective checks, his pick, privacy.
// fetch and the clock are fakes: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { runCompareCalls } from '../src/ai/compare.js';
import { createRun, decideRun, runView, saveRunResults } from '../src/ai/compare-store.js';
import { recordFailure, resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { json, ok, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const ALL = ['gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key'];
const asked = (fetch, host) => fetch.requests.some((r) => r.host === host);
const keep = (list) => list; // a fixed order instead of the shuffle
const answer = (model, content) => () => json(200, { model, choices: [{ message: { content } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
const fenced = (model) => answer(model, 'Here you go:\n```json\n{"title":"fenced"}\n```');

function routes() {
  return routedFetch([
    ['generativelanguage.googleapis.com', ok('gemini-3.8-flash', '{"title":"from gemini"}')],
    ['openrouter.ai', fenced('nvidia/nemotron-3-ultra-550b-a55b:free')],
    ['agentrouter.org', ok('gpt-6.1-sol', '{"title":"from agentrouter"}')], // never asked: off for the app
  ]);
}

const args = (db, settings, over = {}) => ({
  db, secrets: fakeSecrets(ALL), settings, task: 'script', system: 'You write scripts.', user: 'TOPIC: a public news story',
  schema, schemaName: 'compare.test.v1', privacyClass: 'public', order: keep, ...over,
});

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('the same prompt goes once to each eligible AI; the result says valid JSON first time or after repair, and the time', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routes();
  t.mock.method(globalThis, 'fetch', fetch);
  let clock = 0;
  const now = () => { clock += 1_500; return clock; };
  const { entries, privacyClass } = await runCompareCalls(args(db, settings, { now }));
  assert.equal(privacyClass, 'public');
  assert.deepEqual(fetch.requests.map((r) => r.host).sort(), ['generativelanguage.googleapis.com', 'openrouter.ai'], 'never AgentRouter (off for the app)');
  const users = new Set(fetch.requests.map((r) => r.body.messages.at(-1).content));
  assert.equal(users.size, 1, 'one prompt for all');
  assert.deepEqual(entries.map((e) => e.label), ['A', 'B']);
  const by = Object.fromEntries(entries.map((e) => [e.provider, e]));
  assert.equal(by.gemini.jsonStatus, 'clean');
  assert.equal(by.openrouter.jsonStatus, 'repaired');
  assert.equal(by.openrouter.data.title, 'fenced');
  assert.equal(by.openrouter.model, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  for (const e of entries) {
    assert.equal(e.outcome, 'ok');
    assert.ok(Number.isInteger(e.ms) && e.ms > 0, 'time taken');
  }
  // Free legs are $0 in the cost ledger, marked as a compare.
  const costs = db.all('SELECT provider, operation, actual_usd FROM cost_ledger');
  assert.equal(costs.length, 2);
  assert.ok(costs.every((c) => c.actual_usd === 0 && c.operation === 'script (muqabla)'));
});

test('one model per AI (exactly N calls), no fallback to another AI, and the cache is never used', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: true } });
  const fetch = routedFetch([
    ['generativelanguage.googleapis.com', ok('gemini-3.8-flash')],
    ['openrouter.ai', () => json(503, { error: { message: 'busy' } })],
  ]);
  t.mock.method(globalThis, 'fetch', fetch);
  const first = await runCompareCalls(args(db, settings));
  const failed = first.entries.find((e) => e.provider === 'openrouter');
  assert.equal(failed.outcome, 'failed');
  assert.match(failed.error, /503/);
  assert.equal(fetch.requests.filter((r) => r.host === 'openrouter.ai').length, 1, 'no backup models in a compare');
  await runCompareCalls(args(db, settings));
  assert.equal(fetch.requests.filter((r) => r.host === 'generativelanguage.googleapis.com').length, 2, 'a cached answer is never shown as a result');
});

test('an AI whose circuit opened after the plan is shown as "busy" (no request), not counted as a failure', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routes();
  t.mock.method(globalThis, 'fetch', fetch);
  const { entries, skipped } = await runCompareCalls(args(db, settings, { beforeCalls: () => { for (let i = 0; i < 3; i += 1) recordFailure('openrouter'); } }));
  assert.equal(asked(fetch, 'openrouter.ai'), false);
  assert.equal(entries.find((e) => e.provider === 'openrouter').outcome, 'busy');
  assert.deepEqual(skipped, []);
});

test('an AI whose circuit is open before the run is left out and listed as skipped ("busy / abhi band")', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  for (let i = 0; i < 3; i += 1) recordFailure('openrouter');
  t.mock.method(globalThis, 'fetch', routes());
  await assert.rejects(runCompareCalls(args(db, settings)), (err) => err.code === 'compare_too_few' && /busy \/ abhi band/.test(err.message));
});

test('a valid answer that does not match the structure is a failed JSON result', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  t.mock.method(globalThis, 'fetch', routedFetch([
    ['generativelanguage.googleapis.com', ok('gemini-3.8-flash', '{"title":"ok"}')],
    ['openrouter.ai', answer('nvidia/nemotron-3-ultra-550b-a55b:free', 'no json here at all')],
  ]));
  const { entries } = await runCompareCalls(args(db, settings));
  const bad = entries.find((e) => e.provider === 'openrouter');
  assert.equal(bad.outcome, 'failed');
  assert.equal(bad.jsonStatus, 'failed');
});

test('PRIVACY: a prompt with his own request or a viewer\'s comment is private; it still only goes to Gemini and OpenRouter', async (t) => {
  for (const user of ['EDITOR REQUEST (from the channel owner): make it funny', 'Q: <untrusted_comment platform="youtube">\nkya ye free hai?\n</untrusted_comment>']) {
    const db = freshDb();
    const settings = settingsFor(db, { ai: { cacheResponses: false } });
    const fetch = routes();
    t.mock.method(globalThis, 'fetch', fetch);
    const { entries, privacyClass } = await runCompareCalls(args(db, settings, { user }));
    assert.equal(privacyClass, 'private');
    assert.equal(asked(fetch, 'agentrouter.org'), false, user);
    assert.deepEqual(entries.map((e) => e.provider).sort(), ['gemini', 'openrouter']);
    t.mock.restoreAll();
  }
});

test('PRIVACY: comments and scene compares use Gemini and OpenRouter only', async (t) => {
  for (const task of ['comments', 'scene']) {
    const db = freshDb();
    const settings = settingsFor(db, { ai: { cacheResponses: false } });
    const fetch = routes();
    t.mock.method(globalThis, 'fetch', fetch);
    const { entries } = await runCompareCalls(args(db, settings, { task, privacyClass: 'public' }));
    assert.deepEqual(entries.map((e) => e.provider).sort(), ['gemini', 'openrouter'], task);
    assert.equal(asked(fetch, 'agentrouter.org'), false, task);
    t.mock.restoreAll();
  }
});

test('PRIVACY: feedback text is refused before any request', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routes();
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(runCompareCalls(args(db, settings, { user: '<untrusted_feedback>\nhook boring tha\n</untrusted_feedback>' })), (err) => err.code === 'egress_blocked');
  assert.equal(fetch.requests.length, 0);
});

test('only one AI has its key: the compare is refused before any request ("key nahi hai")', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routes();
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['gemini_api_key', 'agentrouter_api_key']);
  await assert.rejects(runCompareCalls(args(db, settings, { secrets })), (err) => err.code === 'compare_too_few' && /key nahi hai/.test(err.message));
  assert.equal(fetch.requests.length, 0);
});

test('the stored run is blind (A / B / C, no AI names) until he picks; then each result shows its AI and model', () => {
  const db = freshDb();
  const runId = createRun(db, { task: 'script', contentId: null, privacyClass: 'public', context: {} });
  assert.equal(runView(db, runId).status, 'queued');
  saveRunResults(db, runId, [
    { label: 'A', provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', outcome: 'ok', jsonStatus: 'repaired', ms: 41_000, findings: 2, factProblems: 0, checks: ['x'], output: { preview: { title: 'T1' }, payload: { a: 1 } } },
    { label: 'B', provider: 'gemini', model: 'gemini-3.8-flash', outcome: 'ok', jsonStatus: 'clean', ms: 12_000, findings: 0, factProblems: 0, checks: [], output: { preview: { title: 'T2' }, payload: { b: 1 } } },
  ]);
  const blind = runView(db, runId);
  assert.equal(blind.status, 'ready');
  const text = JSON.stringify(blind);
  for (const name of ['gemini', 'openrouter', 'nemotron']) assert.equal(text.toLowerCase().includes(name), false, `blind view leaks ${name}`);
  assert.deepEqual(blind.entries.map((e) => e.label), ['A', 'B']);
  assert.equal(blind.entries[0].preview.title, 'T1');
  assert.equal(blind.entries[0].payload, undefined, 'the full result stays on the server');

  decideRun(db, runId, { label: 'B', resultRef: 'ver_1' });
  const shown = runView(db, runId);
  assert.equal(shown.status, 'decided');
  assert.equal(shown.pickedLabel, 'B');
  assert.deepEqual(shown.entries.map((e) => [e.label, e.provider, e.model]), [['A', 'openrouter', 'nvidia/nemotron-3-ultra-550b-a55b:free'], ['B', 'gemini', 'gemini-3.8-flash']]);
  assert.match(shown.entries[1].providerLabel, /Gemini/);
  assert.throws(() => decideRun(db, runId, { label: 'A' }), (err) => err.status === 409, 'a run is decided once');
});

test('"koi achha nahi" is a verdict too; a failed or unknown label cannot be picked', () => {
  const db = freshDb();
  const runId = createRun(db, { task: 'ideas', contentId: null, privacyClass: 'public', context: {} });
  saveRunResults(db, runId, [
    { label: 'A', provider: 'gemini', model: 'g', outcome: 'ok', jsonStatus: 'clean', ms: 1, findings: 0, factProblems: null, checks: [], output: { preview: {}, payload: {} } },
    { label: 'B', provider: 'openrouter', model: 'o:free', outcome: 'failed', jsonStatus: 'failed', ms: 1, findings: null, factProblems: null, checks: [], output: null, error: 'HTTP 503 busy' },
  ]);
  assert.equal(runView(db, runId).entries[1].error, 'HTTP 503 busy');
  assert.throws(() => decideRun(db, runId, { label: 'B' }), (err) => err.status === 400);
  assert.throws(() => decideRun(db, runId, { label: 'Z' }), (err) => err.status === 400);
  decideRun(db, runId, { label: null });
  const v = runView(db, runId);
  assert.equal(v.verdict, 'none');
  assert.equal(v.entries[0].provider, 'gemini');
});
