// Tests for Gemini 429 quota handling (per-minute inline retry vs daily quota), the main AI's no-credit pause, the
// "every route shut until a known time" error the script job waits on, and the content.script quota-deferred
// retry scheduling (max 3 days).
//
// No network calls are made: fetch and delays are intercepted in every test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';
import { structuredCall } from '../src/ai/llm.js';
import { deferForQuota } from '../src/jobs/handlers.js';

const schema = z.object({ title: z.string() });
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai/';
const NOOP_DELAY = async () => {};

// ── Response builders ────────────────────────────────────────────────────────

const goodResp = () => new Response(
  JSON.stringify({ model: 'gemini-3.8-flash', choices: [{ message: { content: '{"title":"ok"}' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }),
  { status: 200, headers: { 'Content-Type': 'application/json' } }
);

function geminiPerMinute429(delaySec = 5) {
  return new Response(
    JSON.stringify([{ error: {
      code: 429, message: 'You are sending requests too quickly. Please retry after a few seconds.', status: 'RESOURCE_EXHAUSTED',
      details: [
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: `${delaySec}s` },
        { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_requests_per_minute_per_user', quotaId: 'rpm-per-user' }] },
      ],
    }}]),
    { status: 429, headers: { 'Content-Type': 'application/json' } }
  );
}

function geminiDailyQuota429(delaySec = 86400) {
  return new Response(
    JSON.stringify([{ error: {
      code: 429, message: 'You exceeded your current quota, please check your plan and billing details.', status: 'RESOURCE_EXHAUSTED',
      details: [
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: `${delaySec}s` },
        { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_requests_per_day_per_user', quotaId: 'rpd-per-user' }] },
      ],
    }}]),
    { status: 429, headers: { 'Content-Type': 'application/json' } }
  );
}

const geminiDailyQuotaNoRetryInfo = () => new Response(
  JSON.stringify([{ error: {
    code: 429, message: 'You exceeded your current quota, please check your plan and billing details.', status: 'RESOURCE_EXHAUSTED',
    details: [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_requests_per_day_per_user', quotaId: 'rpd-per-user' }] },
    ],
  }}]),
  { status: 429, headers: { 'Content-Type': 'application/json' } }
);

// ── Gemini 429: per-minute inline retry ──────────────────────────────────────

test('Gemini per-minute 429 (retryDelay ≤ 60 s) → retries once inline and succeeds', async (t) => {
  let callCount = 0;
  const delaysMade = [];
  t.mock.method(globalThis, 'fetch', async () => {
    callCount++;
    return callCount === 1 ? geminiPerMinute429(5) : goodResp();
  });

  const result = await openaiCompatibleStructured({
    baseUrl: GEMINI_BASE, apiKey: 'g-key', model: 'gemini-3.8-flash',
    system: 'sys', user: 'usr', schema,
    _delayFn: async (ms) => { delaysMade.push(ms); },
  });

  assert.equal(callCount, 2, 'retried exactly once after per-minute 429');
  assert.equal(delaysMade.length, 1, 'delayed once before the retry');
  assert.equal(delaysMade[0], 5000, 'delay matches the reported retryDelay (5 s → 5000 ms)');
  assert.deepEqual(result.data, { title: 'ok' });
});

test('Gemini per-minute 429 still 429 after retry → throws retryable error, no further inline retry', async (t) => {
  let callCount = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    callCount++;
    return geminiPerMinute429(3);
  });

  await assert.rejects(
    () => openaiCompatibleStructured({
      baseUrl: GEMINI_BASE, apiKey: 'g-key', model: 'gemini-3.8-flash',
      system: 'sys', user: 'usr', schema,
      _delayFn: NOOP_DELAY,
    }),
    (err) => {
      assert.equal(callCount, 2, 'fetch called twice — no third attempt');
      assert.equal(err.retryable, true, 'error is retryable');
      return true;
    }
  );
});

// ── Gemini 429: daily quota → ai_quota with midnight-LA retryAfter ───────────

test('Gemini daily-quota 429 (retryDelay > 60 s) → throws ai_quota, retryable, with retryAfter', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => geminiDailyQuota429(86400));

  await assert.rejects(
    () => openaiCompatibleStructured({
      baseUrl: GEMINI_BASE, apiKey: 'g-key', model: 'gemini-3.8-flash',
      system: 'sys', user: 'usr', schema,
    }),
    (err) => {
      assert.equal(err.code, 'ai_quota', 'code is ai_quota');
      assert.equal(err.retryable, true, 'marked retryable so the job queue can schedule a retry');
      assert.ok(typeof err.details?.retryAfter === 'string', 'has retryAfter ISO string');
      assert.ok(new Date(err.details.retryAfter) > new Date(), 'retryAfter is in the future');
      return true;
    }
  );
});

test('Gemini daily-quota retryAfter falls exactly at midnight America/Los_Angeles (DST-aware)', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => geminiDailyQuota429(86400));

  await assert.rejects(
    () => openaiCompatibleStructured({
      baseUrl: GEMINI_BASE, apiKey: 'g-key', model: 'gemini-3.8-flash',
      system: 'sys', user: 'usr', schema,
    }),
    (err) => {
      const laHour = Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles', hour: '2-digit', hour12: false,
      }).format(new Date(err.details.retryAfter)));
      assert.equal(laHour, 0, 'retryAfter is midnight LA (hour = 0 in America/Los_Angeles)');
      const laMin = Number(new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles', minute: '2-digit', hour12: false,
      }).format(new Date(err.details.retryAfter)));
      assert.equal(laMin, 0, 'retryAfter is at :00 minutes');
      return true;
    }
  );
});

test('Gemini daily-quota 429 with no RetryInfo but daily quotaMetric → throws ai_quota', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => geminiDailyQuotaNoRetryInfo());

  await assert.rejects(
    () => openaiCompatibleStructured({
      baseUrl: GEMINI_BASE, apiKey: 'g-key', model: 'gemini-3.8-flash',
      system: 'sys', user: 'usr', schema,
    }),
    (err) => {
      assert.equal(err.code, 'ai_quota', 'daily quotaMetric without RetryInfo still gives ai_quota');
      assert.equal(err.retryable, true);
      return true;
    }
  );
});

// Google's own shape: the window is named only in the CamelCase quota id, and a spent day often says "retry in 23s".
const geminiRealDaily429 = () => new Response(
  JSON.stringify([{ error: {
    code: 429, message: 'You exceeded your current quota. Please retry in 23.4s.', status: 'RESOURCE_EXHAUSTED',
    details: [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '23s' },
    ],
  }}]),
  { status: 429, headers: { 'Content-Type': 'application/json' } }
);

test('Gemini\'s real daily-quota answer (PerDay quota id, "retry in 23s") is a spent day, not a minute wait', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls += 1; return geminiRealDaily429(); });
  await assert.rejects(
    () => openaiCompatibleStructured({ baseUrl: GEMINI_BASE, apiKey: 'g-key', model: 'gemini-3.8-flash', system: 'sys', user: 'usr', schema, _delayFn: NOOP_DELAY }),
    (err) => err.code === 'ai_quota' && typeof err.details?.retryAfter === 'string',
  );
  assert.equal(calls, 1, 'no inline retry against a spent day');
});

test('a per-minute answer never holds the call longer than a minute, and odd details do not crash it', async (t) => {
  const waits = [];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    if (calls > 1) return goodResp();
    return new Response(JSON.stringify([{ error: { code: 429, message: 'slow down', details: [null, { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '90000s' }] } }]), { status: 429 });
  });
  const r = await openaiCompatibleStructured({ baseUrl: GEMINI_BASE, apiKey: 'g-key', model: 'gemini-3.8-flash', system: 'sys', user: 'usr', schema, _delayFn: async (ms) => { waits.push(ms); } });
  assert.deepEqual(r.data, { title: 'ok' });
  assert.deepEqual(waits, [60_000], 'capped at 60 s');
});

// ── The main AI without credit, and every route shut until a known time ──────

const PRIMARY_URL = 'http://127.0.0.1:9977/v1';
const OPENAI_SETTINGS = {
  ai: {
    provider: 'openai_compatible',
    openaiCompatible: { label: 'test', baseUrl: PRIMARY_URL, model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 },
    cacheResponses: false,
    freeFallbacks: true,
  },
};

const noCredit = () => new Response(
  JSON.stringify({ error: { message: 'quota exceeded', type: 'insufficient_quota', code: 'insufficient_quota' } }),
  { status: 429, headers: { 'Content-Type': 'application/json' } }
);
const geminiOk = () => new Response(
  JSON.stringify({ model: 'gemini-3.8-flash', choices: [{ message: { content: '{"title":"ok"}' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }),
  { status: 200, headers: { 'Content-Type': 'application/json' } }
);

const mockSecrets = (have = {}) => ({ has: (n) => Object.hasOwn(have, n), get: async (n) => have[n] ?? null });
// The main AI → free fallback path is for tasks without a per-task pick in Settings → AI ('variant': same size estimate as a
// script). A per-task pick (script, ideas, ...) skips the main AI: test/ai-task-routing.test.js.
const callArgs = (db, settings, secrets) => ({ db, secrets, settings, task: 'variant', system: 'sys', user: 'usr', schema, schemaName: 'quota.test.v1' });

test('OpenAI insufficient_quota → the main AI is paused; the second call goes straight to Gemini', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_SETTINGS);
  const secrets = mockSecrets({ openai_api_key: 'sk-test', gemini_api_key: 'g-key' });
  const captured = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    captured.push(String(url));
    return url.includes('127.0.0.1:9977') ? noCredit() : geminiOk();
  });

  const r1 = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(r1.provider, 'gemini', 'first call falls back to Gemini');
  assert.equal(captured.filter((u) => u.includes('127.0.0.1:9977')).length, 1, 'OpenAI called once on the first attempt');

  captured.length = 0;
  const r2 = await structuredCall(callArgs(db, settings, secrets));
  assert.equal(r2.provider, 'gemini', 'second call still answers from Gemini');
  assert.equal(captured.filter((u) => u.includes('127.0.0.1:9977')).length, 0, 'the paused main AI is not asked again');
});

test('no credit on the main AI and Gemini\'s day spent → ai_quota with Gemini\'s reset, so the script waits', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_SETTINGS);
  const secrets = mockSecrets({ openai_api_key: 'sk-test', gemini_api_key: 'g-key' });
  t.mock.method(globalThis, 'fetch', async (url) => (String(url).includes('127.0.0.1:9977') ? noCredit() : geminiRealDaily429()));

  for (const round of ['first call (main AI tried)', 'second call (main AI paused)']) {
    await assert.rejects(structuredCall(callArgs(db, settings, secrets)), (err) => {
      assert.equal(err.code, 'ai_quota', round);
      assert.ok(new Date(err.details?.retryAfter) > new Date(), `${round}: carries Gemini's reset time`);
      return true;
    });
  }
});

test('a main AI that is only rate-limited is not a wall: no quota wait, even when Gemini\'s day is spent', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, OPENAI_SETTINGS);
  const secrets = mockSecrets({ openai_api_key: 'sk-test', gemini_api_key: 'g-key' });
  const busy = () => new Response(JSON.stringify({ error: { message: 'slow down', type: 'requests', code: 'rate_limit_exceeded' } }), { status: 429, headers: { 'Content-Type': 'application/json', 'retry-after': '20' } });
  t.mock.method(globalThis, 'fetch', async (url) => (String(url).includes('127.0.0.1:9977') ? busy() : geminiRealDaily429()));

  await assert.rejects(structuredCall(callArgs(db, settings, secrets)), (err) => {
    assert.notEqual(err.code, 'ai_quota');
    assert.equal(err.details?.retryAfter, undefined);
    return true;
  });
});

// ── content.script quota-deferred retry scheduling ───────────────────────────

test('deferForQuota: updates state_reason and enqueues a retry job', (t) => {
  const db = freshDb();
  const contentId = db.run(
    "INSERT INTO content_items (id, title, series, pillar, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Test', 'main', 'edu', 'hi', 'scripted', '[]', datetime('now'), datetime('now'))",
    'cnt_test_quota_1'
  );

  // Use a fixed retryAfter in the near future
  const retryAfter = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(); // 2 hours from now
  const result = deferForQuota(db, 'cnt_test_quota_1', {
    retryAfter, quotaWaits: 0, instructions: null, chain: true,
  });

  assert.equal(result.quotaDeferred, true, 'returns quotaDeferred: true');
  assert.ok(result.retryAfter, 'returns retryAfter');

  // retryAfter in result should be 5 minutes past the original
  const diff = new Date(result.retryAfter) - new Date(retryAfter);
  assert.ok(diff >= 5 * 60_000 - 100 && diff <= 5 * 60_000 + 100, 'retryAfter is retryAfter + 5 min');

  // state_reason on the content item should mention IST time
  const row = db.get('SELECT state_reason FROM content_items WHERE id = ?', 'cnt_test_quota_1');
  assert.ok(row?.state_reason, 'state_reason is set');
  assert.match(row.state_reason, /quota/i, 'state_reason mentions quota');
  // "Waiting for …" means "waiting for his recording" (holdIfWaiting): Home would list it under Ready to record.
  assert.doesNotMatch(row.state_reason, /^Waiting for/, 'never reads as waiting for his recording');
  assert.match(row.state_reason, /IST/, 'state_reason shows IST time');

  // A retry job should have been enqueued
  const job = db.get("SELECT * FROM jobs WHERE type = 'content.script' AND payload_json LIKE '%cnt_test_quota_1%'");
  assert.ok(job, 'retry job enqueued');
  assert.ok(new Date(job.run_after) > new Date(), 'retry job runs in the future');
  const payload = JSON.parse(job.payload_json);
  assert.equal(payload.quotaWaits, 1, 'quotaWaits incremented to 1');
});

test('deferForQuota: second day (quotaWaits = 1) → still defers, quotaWaits becomes 2', (t) => {
  const db = freshDb();
  db.run(
    "INSERT INTO content_items (id, title, series, pillar, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Test', 'main', 'edu', 'hi', 'scripted', '[]', datetime('now'), datetime('now'))",
    'cnt_test_quota_2'
  );

  const retryAfter = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const result = deferForQuota(db, 'cnt_test_quota_2', { retryAfter, quotaWaits: 1, instructions: null, chain: true });
  assert.equal(result.quotaDeferred, true);

  const job = db.get("SELECT * FROM jobs WHERE type = 'content.script' AND payload_json LIKE '%cnt_test_quota_2%'");
  assert.equal(JSON.parse(job.payload_json).quotaWaits, 2, 'quotaWaits incremented to 2');
});

test('deferForQuota: third day (quotaWaits = 2) → still defers (last chance)', (t) => {
  const db = freshDb();
  db.run(
    "INSERT INTO content_items (id, title, series, pillar, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Test', 'main', 'edu', 'hi', 'scripted', '[]', datetime('now'), datetime('now'))",
    'cnt_test_quota_3'
  );
  const retryAfter = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const result = deferForQuota(db, 'cnt_test_quota_3', { retryAfter, quotaWaits: 2, instructions: null, chain: true });
  assert.equal(result.quotaDeferred, true);
  const job = db.get("SELECT * FROM jobs WHERE type = 'content.script' AND payload_json LIKE '%cnt_test_quota_3%'");
  assert.equal(JSON.parse(job.payload_json).quotaWaits, 3);
});

test('deferForQuota: after 3 days (quotaWaits = 3) → throws, does not enqueue', (t) => {
  const db = freshDb();
  db.run(
    "INSERT INTO content_items (id, title, series, pillar, language, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Test', 'main', 'edu', 'hi', 'scripted', '[]', datetime('now'), datetime('now'))",
    'cnt_test_quota_4'
  );
  const retryAfter = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

  assert.throws(
    () => deferForQuota(db, 'cnt_test_quota_4', { retryAfter, quotaWaits: 3, instructions: null, chain: true }),
    (err) => {
      assert.equal(err.retryable, false, 'permanent failure after 3 days');
      return true;
    }
  );

  const job = db.get("SELECT * FROM jobs WHERE type = 'content.script' AND payload_json LIKE '%cnt_test_quota_4%'");
  assert.ok(!job, 'no retry job enqueued when quota exhausted for 3 days');
});
