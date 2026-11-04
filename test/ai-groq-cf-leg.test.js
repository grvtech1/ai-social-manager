// Groq and Cloudflare Workers AI as free legs (src/ai/llm.js + provider-registry.js). fetch is mocked: NO network, no real key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, askOneLeg, forgetLegFailures } from '../src/ai/llm.js';
import { resetAllCircuits, circuitStatus, recordFailure } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth, getProviderHealth } from '../src/ai/provider-health.js';
import { KEYS, json, ok, busy, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const ACCOUNT = KEYS.cloudflare_account_id;
const CF_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions`;
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const BOTH = ['groq_api_key', 'cloudflare_api_token', 'cloudflare_account_id'];

// A public call with no per-task pick, so the fallback order decides (the default picks are Gemini; a raw empty map reads as none).
const orderOnly = (db, ai = {}) => {
  const base = settingsFor(db, { ai: { cacheResponses: false, ...ai } });
  return { ...base, ai: { ...base.ai, taskProviders: {} } };
};
const args = (db, settings, secrets, over = {}) => ({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'groqcf.test.v1', ...over });
const seq = (...responders) => { let i = 0; return () => responders[Math.min(i++, responders.length - 1)](); };
const dayLimitGroq = () => json(429, { error: { message: 'Rate limit reached for model `openai/gpt-oss-120b` in organization `org_01` service tier `on_demand` on requests per day (RPD): Limit 1000, Used 1000, Requested 1. Please try again in 14m24s.', type: 'requests', code: 'rate_limit_exceeded' } }, { 'retry-after': '864' });
const minuteLimitGroq = () => json(429, { error: { message: 'Rate limit reached for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Used 7900, Requested 500. Please try again in 3.2s.', type: 'tokens', code: 'rate_limit_exceeded' } }, { 'retry-after': '4' });
const cfDayLimit = () => json(429, { result: null, success: false, errors: [{ code: 3036, message: "You have used up your daily free allocation of 10,000 neurons. Please upgrade to Cloudflare's Workers Paid plan if you would like to continue usage." }], messages: [] });

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('Groq answers at $0: its own URL and key, json_object mode, the default model, a ledger row', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.groq.com', ok('openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key'])));
  assert.equal(res.provider, 'groq');
  assert.equal(res.usd, 0);
  assert.deepEqual(res.data, { title: 'ok' });
  assert.equal(fetch.requests.length, 1);
  const [r] = fetch.requests;
  assert.equal(r.url, GROQ_URL);
  assert.equal(r.auth, `Bearer ${KEYS.groq_api_key}`);
  assert.equal(r.body.model, 'openai/gpt-oss-120b');
  assert.deepEqual(r.body.response_format, { type: 'json_object' });
  assert.equal(Object.hasOwn(r.body, 'max_tokens'), false, 'Groq needs no output limit');
  const row = db.get("SELECT * FROM cost_ledger WHERE provider = 'groq'");
  assert.equal(row.actual_usd, 0);
  assert.equal(row.estimated_usd, 0);
  assert.equal(row.model, 'openai/gpt-oss-120b');
});

test('Cloudflare answers at $0: URL from the account id, token only to its host, its own output limit, no response_format', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.cloudflare.com', ok('@cf/openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['cloudflare_api_token', 'cloudflare_account_id']);
  const res = await structuredCall(args(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), secrets));
  assert.equal(res.provider, 'cloudflare');
  assert.equal(res.usd, 0);
  const [r] = fetch.requests;
  assert.equal(r.url, CF_URL);
  assert.equal(r.auth, `Bearer ${KEYS.cloudflare_api_token}`);
  assert.equal(r.body.model, '@cf/openai/gpt-oss-120b');
  assert.equal(Object.hasOwn(r.body, 'response_format'), false);
  assert.ok(r.body.max_tokens >= 4500, 'Workers AI defaults to 256 output tokens, so the leg sends its own');
  assert.equal(db.get("SELECT * FROM cost_ledger WHERE provider = 'cloudflare'").actual_usd, 0);
});

test('Cloudflare needs both slots: a token without the account ID is not tried, and the message says what is missing', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['cloudflare_api_token']);
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), secrets)), (err) => {
    assert.match(err.message, /Cloudflare/);
    assert.match(err.message, /account ID/);
    return true;
  });
  assert.equal(fetch.requests.length, 0);
  assert.deepEqual(secrets.read, [], 'no secret was read for a leg that cannot be used');
});

test('a stored account ID with odd characters is refused before the token is read or anything is sent', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['cloudflare_api_token', 'cloudflare_account_id']);
  const get = secrets.get;
  secrets.get = async (name) => (name === 'cloudflare_account_id' ? (secrets.read.push(name), '../../evil.example/x') : get(name));
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), secrets)), (err) => {
    assert.equal(err.code, 'leg_setup_invalid');
    assert.match(err.message, /account ID/);
    return true;
  });
  assert.equal(fetch.requests.length, 0);
  assert.equal(secrets.read.includes('cloudflare_api_token'), false, 'the token was not read');
});

test('the default fallback order is untouched: keys for both new legs are stored, yet neither is called', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db);
  assert.deepEqual(settings.ai.fallbackChain, ['gemini', 'openrouter']);
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy], ['openrouter.ai', busy], ['api.groq.com', ok()], ['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['gemini_api_key', 'openrouter_api_key', ...BOTH]))));
  assert.equal(fetch.requests.some((r) => r.host === 'api.groq.com' || r.host === 'api.cloudflare.com'), false);
});

test('added to his order, the legs run in that order and each key goes only to its own host', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['gemini', 'groq', 'cloudflare'] });
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy], ['api.groq.com', busy], ['api.cloudflare.com', ok('@cf/openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, settings, fakeSecrets(['gemini_api_key', ...BOTH])));
  assert.equal(res.provider, 'cloudflare');
  const expected = { 'generativelanguage.googleapis.com': KEYS.gemini_api_key, 'api.groq.com': KEYS.groq_api_key, 'api.cloudflare.com': KEYS.cloudflare_api_token };
  for (const r of fetch.requests) assert.equal(r.auth, `Bearer ${expected[r.host]}`, r.url);
  assert.deepEqual([...new Set(fetch.requests.map((r) => r.host))], ['generativelanguage.googleapis.com', 'api.groq.com', 'api.cloudflare.com']);
});

test('private work never reaches either leg, even with both keys stored and both in the order', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['groq', 'cloudflare'] });
  const fetch = routedFetch([['api.groq.com', ok()], ['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  for (const over of [{ privacyClass: null }, { task: 'comments', privacyClass: 'public' }, { user: '<untrusted_comment id="1">hi</untrusted_comment>' }]) {
    await assert.rejects(structuredCall(args(db, settings, fakeSecrets(BOTH), over)), (err) => {
      assert.equal(err.code, 'egress_blocked');
      assert.match(err.message, /only gets public work/);
      return true;
    });
  }
  assert.equal(fetch.requests.length, 0);
});

test('a model id off the free list is never sent and its key is not read for it (askOneLeg: one model, no backups)', async (t) => {
  const db = freshDb();
  const base = orderOnly(db, { fallbackChain: ['groq', 'cloudflare'] });
  const fetch = routedFetch([['api.groq.com', ok()], ['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  for (const [id, key, bad] of [['groq', 'groq_api_key', 'llama-3.3-70b-versatile'], ['cloudflare', 'cloudflare_api_token', '@cf/moonshotai/kimi-k2.6']]) {
    const settings = { ...base, ai: { ...base.ai, fallbackModels: { ...base.ai.fallbackModels, [id]: bad } } };
    const secrets = fakeSecrets(BOTH);
    await assert.rejects(askOneLeg(id, args(db, settings, secrets)), (err) => {
      assert.equal(err.code, 'paid_model_refused');
      assert.match(err.message, /not on the free list/);
      return true;
    });
    assert.equal(secrets.read.includes(key), false, `${id}: the key was not read`);
  }
  assert.equal(fetch.requests.length, 0);
});

test('a bad default model is skipped and the backups on the free list answer', async (t) => {
  const db = freshDb();
  const base = orderOnly(db, { fallbackChain: ['groq'] });
  const settings = { ...base, ai: { ...base.ai, fallbackModels: { ...base.ai.fallbackModels, groq: 'llama-3.3-70b-versatile' } } };
  const fetch = routedFetch([['api.groq.com', ok('openai/gpt-oss-20b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, settings, fakeSecrets(['groq_api_key'])));
  assert.equal(res.provider, 'groq');
  assert.equal(fetch.requests.some((r) => r.body.model === 'llama-3.3-70b-versatile'), false);
  assert.equal(fetch.requests[0].body.model, 'openai/gpt-oss-20b');
});

test('JSON repair: an answer in a code fence is read, and the result says it was repaired', async (t) => {
  const db = freshDb();
  const fenced = () => json(200, { model: 'openai/gpt-oss-120b', choices: [{ message: { content: 'Here you go:\n```json\n{"title":"ok",}\n```' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', fenced]]));
  const res = await structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key'])));
  assert.deepEqual(res.data, { title: 'ok' });
  assert.equal(res.jsonRepaired, true);
});

test('429 per minute: that model rests and the next Groq model answers', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.groq.com', seq(minuteLimitGroq, ok('openai/gpt-oss-20b'))]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key'])));
  assert.equal(res.provider, 'groq');
  assert.deepEqual(fetch.requests.map((r) => r.body.model), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
});

test('429 on every Groq model counts once in the circuit; three such calls open it and the leg is skipped', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.groq.com', minuteLimitGroq]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['groq_api_key']);
  const settings = orderOnly(db, { fallbackChain: ['groq'] });
  await assert.rejects(structuredCall(args(db, settings, secrets)), (err) => err.code === 'ai_rate_limited');
  assert.equal(fetch.requests.length, 3, 'all three models were tried');
  assert.equal(circuitStatus('groq'), 'closed');
  for (let i = 0; i < 2; i += 1) await assert.rejects(structuredCall(args(db, settings, secrets)));
  assert.equal(circuitStatus('groq'), 'open');
  const before = fetch.requests.length;
  await assert.rejects(structuredCall(args(db, settings, secrets)), (err) => /skipped/i.test(err.message));
  assert.equal(fetch.requests.length, before, 'no request while the circuit is open');
});

test('a spent Groq day (429 per day) is a quota, not a fault: the next model is tried, the health says quota, the circuit stays closed', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.groq.com', seq(dayLimitGroq, ok('openai/gpt-oss-20b'))]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key'])));
  assert.equal(res.model, 'openai/gpt-oss-20b');
  assert.equal(circuitStatus('groq'), 'closed');
});

test('every Groq model out of its day: the error is a quota with the time to try again, and the hint names the free limits', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', dayLimitGroq]]));
  const before = Date.now();
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key']))), (err) => {
    assert.equal(err.code, 'ai_quota');
    const at = Date.parse(err.details.retryAfter);
    assert.ok(at >= before + 800_000 && at <= before + 900_000, 'the Retry-After header (864 s) sets the time');
    assert.match(err.hint, /Groq/);
    assert.match(err.hint, /1,000 requests/);
    assert.match(err.hint, /200K tokens/);
    return true;
  });
  assert.equal(getProviderHealth('groq').status, 'quota');
  assert.equal(circuitStatus('groq'), 'closed', 'a spent day is not a provider fault');
});

test('Cloudflare 503 on one model: the next model answers', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.cloudflare.com', seq(busy, ok('@cf/openai/gpt-oss-20b'))]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(['cloudflare_api_token', 'cloudflare_account_id'])));
  assert.equal(res.model, '@cf/openai/gpt-oss-20b');
  assert.deepEqual(fetch.requests.map((r) => r.body.model), ['@cf/openai/gpt-oss-120b', '@cf/openai/gpt-oss-20b']);
});

test('404 (a retired or unknown model, or a wrong path): the next model is tried; all gone = a clear error without the key', async (t) => {
  const db = freshDb();
  const gone = () => json(404, { result: null, success: false, errors: [{ code: 3042, message: `The model name is invalid. ${KEYS.cloudflare_api_token}` }], messages: [] });
  const fetch = routedFetch([['api.cloudflare.com', gone]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(['cloudflare_api_token', 'cloudflare_account_id']))), (err) => {
    assert.match(err.message, /HTTP 404/);
    assert.match(err.message, /model name is invalid/, 'Cloudflare\'s own words reach him');
    assert.ok(!`${err.message} ${err.hint}`.includes(KEYS.cloudflare_api_token), 'the token never leaks');
    return true;
  });
  assert.equal(fetch.requests.length, 3);
});

test('Cloudflare 429 "daily free allocation used up" (code 3036): one request, a quota with the next 00:00 UTC, the next leg answers', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.cloudflare.com', cfDayLimit], ['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const settings = orderOnly(db, { fallbackChain: ['cloudflare', 'gemini'] });
  const res = await structuredCall(args(db, settings, fakeSecrets(['gemini_api_key', 'cloudflare_api_token', 'cloudflare_account_id'])));
  assert.equal(res.provider, 'gemini');
  assert.equal(fetch.requests.filter((r) => r.host === 'api.cloudflare.com').length, 1, 'the allowance is per account, so no other Cloudflare model is tried');
  const health = getProviderHealth('cloudflare');
  assert.equal(health.status, 'quota');
  const reset = new Date(health.until);
  assert.equal(reset.getUTCHours(), 0);
  assert.equal(reset.getUTCMinutes(), 0);
  assert.ok(reset.getTime() > Date.now() && reset.getTime() - Date.now() <= 24 * 3_600_000);
});

test('Cloudflare quota alone: the error code is ai_quota and its hint says 10,000 Neurons, 00:00 UTC and that a paid account can still be billed', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.cloudflare.com', cfDayLimit]]));
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(['cloudflare_api_token', 'cloudflare_account_id']))), (err) => {
    assert.equal(err.code, 'ai_quota');
    assert.match(err.hint, /10,000 Neurons/);
    assert.match(err.hint, /00:00 UTC/);
    assert.match(err.hint, /paid account/i);
    assert.match(err.hint, /without a card/i);
    return true;
  });
  assert.equal(circuitStatus('cloudflare'), 'closed');
});

test('timeout and a dropped connection: a retryable error that names the host, never the key', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', async () => { throw Object.assign(new Error(`aborted ${KEYS.groq_api_key}`), { name: 'AbortError' }); });
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key']))), (err) => {
    assert.match(err.message, /api\.groq\.com/);
    assert.match(err.message, /timeout/);
    assert.equal(err.retryable, true);
    return true;
  });
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => { throw new Error(`socket hang up ${KEYS.cloudflare_api_token}`); });
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(['cloudflare_api_token', 'cloudflare_account_id']))), (err) => {
    assert.match(err.message, /api\.cloudflare\.com/);
    assert.ok(!err.message.includes(KEYS.cloudflare_api_token));
    return true;
  });
});

test('a malformed body: not JSON at all, and JSON with no usable answer, both end as "not valid JSON" with usage recorded as $0', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['groq'] });
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', () => new Response('<html>Bad gateway</html>', { status: 200 })]]));
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['groq_api_key']))), (err) => err.code === 'ai_bad_output' && /not valid JSON/.test(err.message));
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', ok('openai/gpt-oss-120b', 'Sorry, I cannot help with that.')]]));
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['groq_api_key']))), (err) => err.code === 'ai_bad_output');
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', ok('openai/gpt-oss-120b', '{"unexpected":1}')]]));
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['groq_api_key']))), (err) => /did not match the expected structure/.test(err.message));
  assert.ok(db.all("SELECT actual_usd FROM cost_ledger WHERE provider = 'groq'").every((r) => r.actual_usd === 0));
});

test('401 / 403: "the provider rejected the API key", with the Setup hint, and the key is not echoed', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', () => json(401, { error: { message: `Invalid API Key ${KEYS.groq_api_key}`, type: 'invalid_request_error', code: 'invalid_api_key' } })]]));
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key']))), (err) => {
    assert.equal(err.code, 'missing_requirement');
    assert.ok(!`${err.message} ${err.hint}`.includes(KEYS.groq_api_key));
    return true;
  });
});

test('no key or token appears in any error, ledger row or health entry when the providers echo them back', async (t) => {
  const db = freshDb();
  const echo = (key) => () => json(500, { error: { message: `upstream rejected ${key}` }, errors: [{ code: 1, message: `upstream rejected ${key}` }] });
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', echo(KEYS.groq_api_key)], ['api.cloudflare.com', echo(KEYS.cloudflare_api_token)]]));
  const secrets = fakeSecrets(BOTH);
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq', 'cloudflare'] }), secrets)), (err) => {
    const text = `${err.message} ${err.hint ?? ''} ${JSON.stringify(err.details ?? {})}`;
    for (const key of Object.values(KEYS)) assert.ok(!text.includes(key), `leaked: ${text.slice(0, 200)}`);
    return true;
  });
  const stored = JSON.stringify([db.all('SELECT * FROM cost_ledger'), getProviderHealth('groq'), getProviderHealth('cloudflare')]);
  for (const key of Object.values(KEYS)) assert.ok(!stored.includes(key), 'a key reached the ledger or the health state');
});

test('a task set to Groq goes there first; when Groq is busy the order answers and the job note says so', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'groq' } } });
  const fetch = routedFetch([['api.groq.com', busy], ['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, base, fakeSecrets(['gemini_api_key', 'groq_api_key'])));
  assert.equal(res.provider, 'gemini');
  assert.equal(res.picked, 'groq');
  assert.match(res.note, /Groq was busy \(503\), this time from Gemini/);
  assert.equal(fetch.requests[0].host, 'api.groq.com');
});

test('a task set to Cloudflare with no account ID is skipped with a clear note, and the order answers', async (t) => {
  const db = freshDb();
  const base = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'cloudflare' } } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, base, fakeSecrets(['gemini_api_key', 'cloudflare_api_token'])));
  assert.equal(res.provider, 'gemini');
  assert.match(res.note, /Cloudflare needs its account ID/);
  assert.equal(fetch.requests.every((r) => r.host === 'generativelanguage.googleapis.com'), true);
});

test('saving a new Groq key or Cloudflare token or account ID asks that leg again at once (its circuit closes), no other leg', () => {
  for (const [slot, leg] of [['groq_api_key', 'groq'], ['cloudflare_api_token', 'cloudflare'], ['cloudflare_account_id', 'cloudflare']]) {
    for (let i = 0; i < 3; i += 1) { recordFailure(leg); recordFailure('gemini'); }
    assert.equal(circuitStatus(leg), 'open', `${leg} opened`);
    forgetLegFailures(slot);
    assert.equal(circuitStatus(leg), 'closed', `${slot} closes ${leg}`);
    assert.equal(circuitStatus('gemini'), 'open', 'another leg keeps its state');
    resetAllCircuits();
  }
});

test('askOneLeg: each new leg answers for a compare only when its keys exist; otherwise "cannot take this call"', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['gemini', 'openrouter'] });
  const fetch = routedFetch([['api.groq.com', ok('openai/gpt-oss-120b')], ['api.cloudflare.com', ok('@cf/openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const g = await askOneLeg('groq', args(db, settings, fakeSecrets(['groq_api_key'])));
  assert.equal(g.provider, 'groq');
  const c = await askOneLeg('cloudflare', args(db, settings, fakeSecrets(['cloudflare_api_token', 'cloudflare_account_id'])));
  assert.equal(c.provider, 'cloudflare');
  assert.equal(fetch.requests.length, 2, 'one call each: no backup models');
  for (const [id, names] of [['groq', []], ['cloudflare', ['cloudflare_api_token']], ['cloudflare', ['cloudflare_account_id']]]) {
    await assert.rejects(askOneLeg(id, args(db, settings, fakeSecrets(names))), (err) => err.code === 'ai_leg_unavailable', `${id} ${names}`);
  }
  await assert.rejects(askOneLeg('groq', args(db, settings, fakeSecrets(['groq_api_key']), { task: 'comments' })), (err) => err.code === 'egress_blocked' || err.code === 'ai_leg_unavailable');
  assert.equal(fetch.requests.length, 2);
});
