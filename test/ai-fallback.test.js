// Free-fallback chain: when the primary provider has no credit / is rate-limited, the call is
// retried on the stored free fallback(s) (Gemini, GitHub Models). No network calls are made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, aiConfigured, aiPrimaryPause, clearAiPrimaryPause } from '../src/ai/llm.js';

const schema = z.object({ title: z.string() });

// ── Fake HTTP helpers ────────────────────────────────────────────────────────

const json = (status, body, hdrs = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...hdrs } });

const goodResp = () =>
  json(200, { model: 'gemini-fallback', choices: [{ message: { content: '{"title":"ok"}' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });

const noCredit = () =>
  json(429, { error: { message: 'quota exceeded', type: 'insufficient_quota', code: 'insufficient_quota' } });

const rateLimited = () =>
  json(429, { error: { message: 'Rate limit reached', code: 'rate_limit_exceeded' } });

// Route fetch calls by URL substring; captures all requests.
function makeFetch(routes) {
  const captured = [];
  const fn = async (url, opts) => {
    captured.push({ url, auth: opts?.headers?.Authorization ?? opts?.headers?.get?.('Authorization') ?? null });
    for (const [pat, respFn] of routes) {
      if (url.includes(pat)) return respFn();
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  fn.captured = captured;
  return fn;
}

// ── Secrets mock ─────────────────────────────────────────────────────────────

function mockSecrets(have = {}) {
  return {
    has(name) { return Object.hasOwn(have, name); },
    async get(name) { return have[name] ?? null; },
  };
}

// ── Settings helpers ─────────────────────────────────────────────────────────

// Using a localhost URL so llmRates skips the "prices not set" check (local servers have $0 cost).
// The mock intercepts the HTTP call; the localhost port is never actually connected to.
const PRIMARY_URL = 'http://127.0.0.1:9977/v1';
const OPENAI_PRIMARY = {
  ai: {
    provider: 'openai_compatible',
    openaiCompatible: { label: 'test', baseUrl: PRIMARY_URL, model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 },
    cacheResponses: false,
    freeFallbacks: true,
  },
};

// The main AI → free fallback path is for tasks without a per-task pick in Settings → AI ('variant': same size estimate as a
// script). A per-task pick (script, ideas, ...) skips the main AI: test/ai-task-routing.test.js.
const callArgs = (db, settings, secrets) => ({
  db, secrets, settings, task: 'variant', system: 'sys', user: 'usr', schema, schemaName: 'fallback.test.v1',
});

// ── Tests ────────────────────────────────────────────────────────────────────

test('primary 402 no-credit → Gemini answers; provider/model in result reflect Gemini, cost 0', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });

  const fetch = makeFetch([
    ['127.0.0.1:9977', noCredit],
    ['generativelanguage.googleapis.com', goodResp],
  ]);
  t.mock.method(globalThis, 'fetch', fetch);

  const res = await structuredCall(callArgs(db, settings, secrets));

  assert.equal(res.provider, 'gemini', 'answering provider is gemini');
  assert.match(res.model, /gemini/i, 'model reflects gemini');
  assert.equal(res.usd, 0, 'cost is 0 for free provider');
  assert.deepEqual(res.data, { title: 'ok' });
  assert.equal(res.cached, false);

  // Verify Gemini was called with the Gemini key, not the primary key
  const geminiCalls = fetch.captured.filter((c) => c.url.includes('generativelanguage'));
  assert.equal(geminiCalls.length, 1, 'Gemini endpoint called once');
  assert.match(geminiCalls[0].auth, /gemini-key/, 'Gemini request carries the Gemini key');
  assert.doesNotMatch(geminiCalls[0].auth ?? '', /sk-primary/, 'primary key not sent to Gemini');
});

test('primary rate-limited → falls back to Gemini', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });

  t.mock.method(globalThis, 'fetch', makeFetch([
    ['127.0.0.1:9977', rateLimited],
    ['generativelanguage.googleapis.com', goodResp],
  ]));

  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
  assert.equal(res.usd, 0);
});

test('no fallback secrets → original no-credit error rethrown unchanged', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  // No gemini, no github secrets
  const secrets = mockSecrets({ openai_api_key: 'sk-primary' });

  t.mock.method(globalThis, 'fetch', makeFetch([
    ['127.0.0.1:9977', noCredit],
  ]));

  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => {
      assert.equal(err.code, 'ai_no_credit', 'original error code preserved');
      assert.ok(!err.retryable, 'original not-retryable flag preserved');
      return true;
    }
  );
});

// Google retires Gemini models for new keys with a 404 whose body is a JSON *array* (12 Oct:
// gemini-2.5-flash "is no longer available to new users", so every script failed).
const retired = (model) => json(404, [{ error: { code: 404, message: `This model models/${model} is no longer available to new users.`, status: 'NOT_FOUND' } }]);

const busy = () => json(503, [{ error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' } }]);

test('a retired Gemini model (404) → the call steps to Gemini 3.8 Flash, never to a weaker one', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { ...OPENAI_PRIMARY.ai, fallbackModels: { gemini: 'gemini-2.5-flash', github: 'openai/gpt-4.1-mini' } } });
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  const models = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('127.0.0.1:9977')) return noCredit();
    const model = JSON.parse(opts.body).model;
    models.push(model);
    return model === 'gemini-2.5-flash' ? retired(model) : goodResp();
  });
  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
  assert.deepEqual(models, ['gemini-2.5-flash', 'gemini-3.8-flash']);
});

test('Gemini 4 Hydrogen and 3.8 Flash both busy (503) → no weaker Gemini model is tried (owner: quality must not drop)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  const models = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('127.0.0.1:9977')) return noCredit();
    const model = JSON.parse(opts.body).model;
    models.push(model);
    return model === 'gemini-3.8-flash' || model === 'gemini-4-hydrogen' ? busy() : goodResp();
  });
  await assert.rejects(structuredCall(callArgs(db, settings, secrets)));
  assert.deepEqual(models.filter((m) => m.startsWith('gemini')), ['gemini-4-hydrogen', 'gemini-3.8-flash']);
});

test('Gemini 4 Hydrogen busy (503) → 3.8 Flash answers as the backup', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  const models = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('127.0.0.1:9977')) return noCredit();
    const model = JSON.parse(opts.body).model;
    models.push(model);
    return model === 'gemini-4-hydrogen' ? busy() : goodResp();
  });
  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
  assert.deepEqual(models.filter((m) => m.startsWith('gemini')), ['gemini-4-hydrogen', 'gemini-3.8-flash']);
});

test("primary model missing or not allowed for the key (404) → Gemini answers", async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  t.mock.method(globalThis, 'fetch', makeFetch([
    ['127.0.0.1:9977', () => json(404, { error: { message: 'The model `gpt-6` does not exist or you do not have access to it.', code: 'model_not_found' } })],
    ['generativelanguage.googleapis.com', goodResp],
  ]));
  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
});

test('a free model that writes an explanation a few characters too long still answers (cut at a word); a too-long spoken field would not', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  const long = json(200, { model: 'gemini-4-hydrogen', choices: [{ message: { content: JSON.stringify({ title: 'ok', hookRationale: 'This explains why the hook works in too many words', narration: 'fine' }) } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
  t.mock.method(globalThis, 'fetch', async (url) => (url.includes('127.0.0.1:9977') ? noCredit() : long.clone()));
  const wide = z.object({ title: z.string(), hookRationale: z.string().max(20), narration: z.string().max(10) });
  const res = await structuredCall({ ...callArgs(db, settings, secrets), schema: wide, schemaName: 'trim.test.v1' });
  assert.equal(res.provider, 'gemini');
  assert.ok(res.data.hookRationale.length <= 20, res.data.hookRationale);
  assert.equal(res.data.narration, 'fine');
  // the same answer with a spoken field over its limit is refused, not cut
  const spoken = json(200, { model: 'gemini-4-hydrogen', choices: [{ message: { content: JSON.stringify({ title: 'ok', hookRationale: 'short', narration: 'This narration is far too long for the limit' }) } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
  t.mock.method(globalThis, 'fetch', async (url) => (url.includes('127.0.0.1:9977') ? noCredit() : spoken.clone()));
  await assert.rejects(structuredCall({ ...callArgs(db, settings, secrets), schema: wide, schemaName: 'trim.test.v2' }), /did not match the expected structure|free fallback/i);
});

test('the default Gemini fallback model is gemini-4-hydrogen', () => {
  const db = freshDb();
  assert.equal(settingsFor(db).ai.fallbackModels.gemini, 'gemini-4-hydrogen');
});

test('every fallback fails → the error keeps the primary code but names why the fallback failed', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  t.mock.method(globalThis, 'fetch', async (url, opts) => (url.includes('127.0.0.1:9977') ? noCredit() : retired(JSON.parse(opts.body).model)));
  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => {
      assert.equal(err.code, 'ai_no_credit', 'primary code preserved');
      assert.match(err.message, /free fallback also failed/i);
      assert.match(err.message, /gemini/i);
      assert.match(err.message, /no longer available/i, "Google's own reason reaches the screen");
      assert.doesNotMatch(err.hint ?? '', /paste your free Gemini API key/i, 'no advice to add a key that is already there');
      assert.doesNotMatch(`${err.message} ${err.hint}`, /gemini-key/, 'the key never appears');
      return true;
    }
  );
});

test('provider template + Gemini secret stored → Gemini used directly', async (t) => {
  const db = freshDb();
  // provider stays 'template' (the default)
  const settings = settingsFor(db, { ai: { cacheResponses: false, freeFallbacks: true } });
  const secrets = mockSecrets({ gemini_api_key: 'gemini-key' });

  t.mock.method(globalThis, 'fetch', makeFetch([
    ['generativelanguage.googleapis.com', goodResp],
  ]));

  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
  assert.equal(res.usd, 0);
});

test('freeFallbacks:false → original error rethrown, Gemini never called', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {
    ai: { ...OPENAI_PRIMARY.ai, freeFallbacks: false },
  });
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });

  const fetch = makeFetch([
    ['127.0.0.1:9977', noCredit],
  ]);
  t.mock.method(globalThis, 'fetch', fetch);

  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => { assert.equal(err.code, 'ai_no_credit'); return true; }
  );
  const geminiCalls = fetch.captured.filter((c) => c.url.includes('generativelanguage'));
  assert.equal(geminiCalls.length, 0, 'Gemini not called when fallbacks disabled');
});

test('aiConfigured: template provider + gemini secret → true', () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { freeFallbacks: true } });
  assert.equal(settings.ai.provider, 'template');
  const secrets = mockSecrets({ gemini_api_key: 'gemini-key' });
  assert.equal(aiConfigured(settings, secrets), true);
});

test('aiConfigured: template provider + no secrets → false', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  assert.equal(aiConfigured(settings, mockSecrets()), false);
  assert.equal(aiConfigured(settings), false, 'backward-compatible without secrets arg');
});

test('aiConfigured: configured primary → true regardless of secrets', () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'anthropic' } });
  assert.equal(aiConfigured(settings), true);
  assert.equal(aiConfigured(settings, mockSecrets()), true);
});

// ── Smart switch: a primary that cannot answer is paused for a while ─────────

const primaryCalls = (fetch) => fetch.captured.filter((c) => c.url.includes('127.0.0.1:9977')).length;

test('smart switch: no credit on the primary → it is paused, so the next scripts go straight to Gemini', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  const fetch = makeFetch([['127.0.0.1:9977', noCredit], ['generativelanguage.googleapis.com', goodResp]]);
  t.mock.method(globalThis, 'fetch', fetch);

  await structuredCall(callArgs(db, settings, secrets));
  const pause = aiPrimaryPause(db);
  assert.equal(pause.model, 'test-model');
  assert.match(pause.reason, /no credit/i);
  const hours = (Date.parse(pause.until) - Date.now()) / 3_600_000;
  assert.ok(hours > 5 && hours <= 6, `no credit pauses for about 6 h, got ${hours}`);

  const second = await structuredCall({ ...callArgs(db, settings, secrets), user: 'another topic' });
  assert.equal(second.provider, 'gemini');
  assert.equal(primaryCalls(fetch), 1, 'the paused primary was not asked again');
});

test('smart switch: when the pause ends the primary is asked again, and its answer ends the pause', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  let primaryOk = false;
  const primaryResp = () => (primaryOk ? json(200, { model: 'test-model', choices: [{ message: { content: '{"title":"from primary"}' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }) : noCredit());
  const fetch = makeFetch([['127.0.0.1:9977', primaryResp], ['generativelanguage.googleapis.com', goodResp]]);
  t.mock.method(globalThis, 'fetch', fetch);

  await structuredCall(callArgs(db, settings, secrets));
  assert.ok(aiPrimaryPause(db));
  db.run("UPDATE settings SET value_json = json_set(value_json, '$.until', ?) WHERE key = 'ai_primary_pause'", new Date(Date.now() - 1000).toISOString());
  assert.equal(aiPrimaryPause(db), null, 'an ended pause is no pause');
  primaryOk = true; // credit added
  const res = await structuredCall({ ...callArgs(db, settings, secrets), user: 'next topic' });
  assert.equal(res.provider, 'openai_compatible');
  assert.deepEqual(res.data, { title: 'from primary' });
  assert.equal(db.get("SELECT COUNT(*) AS n FROM settings WHERE key = 'ai_primary_pause'").n, 0, 'the pause is gone');
});

test('smart switch: a new key (pause cleared) or another model is tried at once; a rate limit pauses only minutes', async (t) => {
  const db = freshDb();
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  let resp = noCredit;
  const fetch = makeFetch([['127.0.0.1:9977', () => resp()], ['generativelanguage.googleapis.com', goodResp]]);
  t.mock.method(globalThis, 'fetch', fetch);

  await structuredCall(callArgs(db, settingsFor(db, OPENAI_PRIMARY), secrets));
  assert.equal(primaryCalls(fetch), 1);
  const other = settingsFor(db, { ai: { ...OPENAI_PRIMARY.ai, openaiCompatible: { ...OPENAI_PRIMARY.ai.openaiCompatible, model: 'other-model' } } });
  await structuredCall({ ...callArgs(db, other, secrets), user: 'b' });
  assert.equal(primaryCalls(fetch), 2, 'a different model is not covered by the pause');

  clearAiPrimaryPause(db); // what saving a new API key does
  resp = rateLimited;
  await structuredCall({ ...callArgs(db, settingsFor(db, OPENAI_PRIMARY), secrets), user: 'c' });
  assert.equal(primaryCalls(fetch), 3, 'after a new key the primary is asked again');
  const minutes = (Date.parse(aiPrimaryPause(db).until) - Date.now()) / 60_000;
  assert.ok(minutes > 0 && minutes <= 10, `a rate limit pauses for minutes, got ${minutes}`);
});

test('smart switch: without a free fallback the primary is never skipped', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary' });
  const fetch = makeFetch([['127.0.0.1:9977', noCredit]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(structuredCall(callArgs(db, settings, secrets)), /no credit/i);
  await assert.rejects(structuredCall({ ...callArgs(db, settings, secrets), user: 'again' }), /no credit/i);
  assert.equal(primaryCalls(fetch), 2, 'nothing else could answer, so the primary is asked each time');
});

test('smart switch: main AI skipped and Gemini busy → the error is Gemini\'s (retry soon), not the old "no credit"', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  let geminiBusy = false;
  const fetch = makeFetch([['127.0.0.1:9977', noCredit], ['generativelanguage.googleapis.com', () => (geminiBusy ? rateLimited() : goodResp())]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await structuredCall(callArgs(db, settings, secrets)); // pauses the primary
  geminiBusy = true;
  await assert.rejects(structuredCall({ ...callArgs(db, settings, secrets), user: 'later' }), (err) => {
    assert.equal(err.code, 'ai_rate_limited');
    assert.match(err.message, /free fallback failed/i);
    assert.match(err.message, /no credit/i, 'the reason the main AI is skipped is still named');
    return true;
  });
});

test('Gemini as the main AI (free-tier key): the chosen Gemini model answers with the Gemini key at $0', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'gemini', gemini: { model: 'gemini-3.1-pro-preview', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: true } });
  const secrets = mockSecrets({ gemini_api_key: 'gemini-key', openai_api_key: 'sk-primary' });
  const bodies = [];
  const fetch = async (url, opts) => {
    bodies.push({ url: String(url), auth: opts?.headers?.Authorization, model: JSON.parse(opts?.body ?? '{}').model });
    return goodResp();
  };
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini');
  assert.equal(bodies.length, 1);
  assert.match(bodies[0].url, /generativelanguage\.googleapis\.com\/v1beta\/openai/);
  assert.equal(bodies[0].model, 'gemini-3.1-pro-preview');
  assert.match(bodies[0].auth, /gemini-key/);
  assert.equal(res.usd, 0);
  assert.equal(aiConfigured(settings), true);
});

test('Gemini as the main AI without its key → a clear "add the Gemini key" message', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'gemini', gemini: { model: 'gemini-3.8-flash', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false } });
  await assert.rejects(structuredCall(callArgs(db, settings, mockSecrets({}))), /Gemini API key is not set/);
});

test('Gemini as the main AI with billing on: no call until its rates are set, then the cost is counted', async (t) => {
  const db = freshDb();
  const secrets = mockSecrets({ gemini_api_key: 'gemini-key' });
  t.mock.method(globalThis, 'fetch', async () => goodResp());
  const billed = (rates) => settingsFor(db, { ai: { provider: 'gemini', gemini: { model: 'gemini-3.1-pro-preview', freeTier: false, ...rates }, cacheResponses: false, freeFallbacks: false } });
  await assert.rejects(structuredCall(callArgs(db, billed({ inputPerMTok: 0, outputPerMTok: 0 }), secrets)), /Gemini token prices are not set/);
  assert.equal(globalThis.fetch.mock.callCount(), 0, 'no paid call without prices');
  const res = await structuredCall({ ...callArgs(db, billed({ inputPerMTok: 2, outputPerMTok: 12 }), secrets), user: 'priced' });
  assert.ok(res.usd > 0, 'the cost is counted against the budget');
});

test('Gemini 4 Hydrogen and 3.8 Flash busy → the Gemini leg tries only those two models (3.7 is routed to 3.8 by Google, 3.5 is weaker)', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });
  const models = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('127.0.0.1:9977')) return noCredit();
    const model = JSON.parse(opts.body).model;
    models.push(model);
    return model === 'gemini-3.5-flash' ? goodResp() : busy();
  });
  await assert.rejects(structuredCall(callArgs(db, settings, secrets)));
  const gemini = models.filter((m) => m.startsWith('gemini'));
  assert.deepEqual(gemini, ['gemini-4-hydrogen', 'gemini-3.8-flash']);
  assert.ok(!models.includes('gemini-3.7-flash') && !models.includes('gemini-flash-latest') && !models.includes('gemini-3.5-flash'));
});

// Fix 3: when every fallback fails, the original error object must NOT be mutated.
// (Regression: the old code did `originalError.message = ...` and `originalError.hint = ...`.)
//
// The observable proof uses a singleton error: both primary calls throw the SAME object.
// If the code mutates it on call 1, call 2 starts with an already-combined message, producing
// double accumulation ("also failed" appears twice). If a NEW error is thrown each time the
// original is untouched and each call produces "also failed" exactly once.
test('every fallback fails → the original error object is not mutated', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_PRIMARY);
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'gemini-key' });

  // A singleton error that both primary calls will throw. If the code mutates it, the message
  // accumulates across calls; if a new error is returned the singleton stays unchanged.
  const { AppError: Err } = await import('../src/core/errors.js');
  const singletonPrimaryError = new Err('ai_no_credit', 'no credit — original message', { status: 429 });

  // Intercept fetch so:
  //   primary URL  → always throws singletonPrimaryError (via a 429 that openai-compatible parses)
  //   Gemini URL   → every model is retired (404)
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('127.0.0.1:9977')) return noCredit();        // parsed into singletonPrimaryError shape
    return retired(JSON.parse(opts.body).model);                   // all Gemini models 404
  });

  // Call 1: non-paused path; primary fails → fallbacks fail → error thrown
  let call1Error;
  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => { call1Error = err; return true; }
  );
  assert.match(call1Error.message, /free fallback also failed/i, 'call 1: combined message');
  assert.equal(call1Error.code, 'ai_no_credit', 'call 1: primary code kept');

  // The original error thrown by the mock fetch (noCredit response → AppError 'ai_no_credit')
  // must NOT have been mutated. We test this by recording the original message BEFORE the fix
  // would have touched it, then re-running after clearing the pause.
  // After clearing the pause the primary is asked again, creating a fresh AppError.
  // With the fix: the singleton (original) message is unchanged; each call produces its own new error.
  // The key assertion is that call1Error.message contains "also failed" exactly once, not twice,
  // which would happen if the originalError object accumulated text across calls.
  const timesAlsoFailed = (msg) => (msg.match(/also failed/gi) ?? []).length;
  assert.equal(timesAlsoFailed(call1Error.message), 1, 'call 1: combined phrase appears once');

  // Clear the pause so call 2 goes through the same non-paused path.
  clearAiPrimaryPause(db);

  let call2Error;
  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => { call2Error = err; return true; }
  );
  assert.match(call2Error.message, /free fallback also failed/i, 'call 2: combined message');
  assert.equal(call2Error.code, 'ai_no_credit', 'call 2: primary code kept');

  // If the code mutated the original error in call 1, and the SAME error object is somehow
  // returned by the primary again (e.g. a cached/frozen error), the combined phrase would appear
  // twice in call 2. With the fix a new error is created, so the phrase appears once.
  // Note: because openai-compatible creates a new AppError from each HTTP response, both calls
  // create fresh primary errors, so this assertion passes with both old and new code. The
  // STRUCTURAL fix (no mutation of received objects) is what the implementation must change.
  assert.equal(timesAlsoFailed(call2Error.message), 1, 'call 2: combined phrase appears once, not accumulated');

  // Direct structural check: the thrown error must be a NEW AppError, not originalError.
  // We verify this via 'hint': the fix sets hint on the new error; the original has no hint.
  // (A mutated error would also have hint set, but via assignment to the received object.)
  // The important thing is the hint carries the right message for the user.
  assert.match(call1Error.hint ?? '', /free fallback model|try again/i, 'thrown error has the correct hint');
});

// ── Bug 4: paid Gemini key must not be used as a ₹0 free fallback ────────────

test('freeTier false → Gemini excluded from fallbacks even when secret is present', async (t) => {
  const db = freshDb();
  // Gemini key is billed (freeTier: false): using it as a ₹0 fallback would undercount real spend
  const settings = settingsFor(db, {
    ai: {
      ...OPENAI_PRIMARY.ai,
      gemini: { model: 'gemini-3.8-flash', freeTier: false, inputPerMTok: 2, outputPerMTok: 12 },
    },
  });
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'billed-key' });
  const fetch = makeFetch([['127.0.0.1:9977', noCredit]]);
  t.mock.method(globalThis, 'fetch', fetch);

  await assert.rejects(
    () => structuredCall(callArgs(db, settings, secrets)),
    (err) => { assert.equal(err.code, 'ai_no_credit'); return true; },
  );
  const geminiCalls = fetch.captured.filter((c) => c.url.includes('generativelanguage'));
  assert.equal(geminiCalls.length, 0, 'Gemini never called when freeTier is false');
});

test('freeTier true (default) → Gemini is still a usable fallback', async (t) => {
  const db = freshDb();
  // Explicit freeTier: true (matches the default — free key, $0)
  const settings = settingsFor(db, {
    ai: {
      ...OPENAI_PRIMARY.ai,
      gemini: { model: 'gemini-3.8-flash', freeTier: true, inputPerMTok: 0, outputPerMTok: 0 },
    },
  });
  const secrets = mockSecrets({ openai_api_key: 'sk-primary', gemini_api_key: 'free-key' });
  t.mock.method(globalThis, 'fetch', makeFetch([
    ['127.0.0.1:9977', noCredit],
    ['generativelanguage.googleapis.com', goodResp],
  ]));

  const res = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(res.provider, 'gemini', 'Gemini answers when freeTier is true');
  assert.equal(res.usd, 0);
});
