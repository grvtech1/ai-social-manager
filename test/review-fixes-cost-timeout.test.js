// #17 Paid work escaping the spending ledger; #18 Network stalls.
//
// #17a: paidTts records each scene's cost as it succeeds — a failure after some scenes must not
//       leave billed work unrecorded.
// #17b: openai-compatible.js attaches the provider-reported usage to ai_bad_output errors so
//       llm.js can record the cost even when validation fails.
// #18:  The AbortController timer is cleared only after res.json() finishes; a server that sends
//       headers but never ends the body is killed at the deadline.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';

const schema = z.object({ title: z.string() });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// ── #17b: usage attached to ai_bad_output errors ─────────────────────────────

test('#17b: usage is attached to the error when the JSON body cannot be parsed', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    new Response('not json at all', { status: 200, headers: { 'Content-Type': 'application/json' } })
  );
  await assert.rejects(
    openaiCompatibleStructured({ baseUrl: 'https://api.example.test/v1', apiKey: 'sk', model: 'm', system: 's', user: 'u', schema }),
    (err) => {
      assert.equal(err.code, 'ai_bad_output');
      // Before the fix, err.usage is undefined — the test fails here.
      assert.ok(err.usage !== undefined, 'usage must be attached to the error even when JSON parse fails');
      assert.deepEqual(err.usage, { inputTokens: 0, outputTokens: 0 });
      return true;
    }
  );
});

test('#17b: usage is attached to the error when schema validation fails', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    json(200, { model: 'm-2026', choices: [{ message: { content: '{"wrong_field":"hello"}' } }], usage: { prompt_tokens: 12, completion_tokens: 7 } })
  );
  await assert.rejects(
    openaiCompatibleStructured({ baseUrl: 'https://api.example.test/v1', apiKey: 'sk', model: 'm', system: 's', user: 'u', schema }),
    (err) => {
      assert.equal(err.code, 'ai_bad_output');
      // Before the fix, err.usage is undefined — the test fails here.
      assert.ok(err.usage !== undefined, 'usage must be attached to the error when schema validation fails');
      assert.deepEqual(err.usage, { inputTokens: 12, outputTokens: 7 });
      assert.equal(err.responseModel, 'm-2026');
      return true;
    }
  );
});

test('#17b: a good answer continues to include usage (regression)', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    json(200, { model: 'm-ok', choices: [{ message: { content: '{"title":"Good"}' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } })
  );
  const r = await openaiCompatibleStructured({ baseUrl: 'https://api.example.test/v1', apiKey: 'sk', model: 'm', system: 's', user: 'u', schema });
  assert.deepEqual(r.data, { title: 'Good' });
  assert.deepEqual(r.usage, { inputTokens: 5, outputTokens: 3 });
});

// ── #17a: paidTts per-scene cost recording ───────────────────────────────────

test('#17a: paidTts records the first scene\'s cost when the second scene fetch fails', async (t) => {
  const { freshDb, settingsFor } = await import('./helpers.js');
  const path = await import('node:path');
  const fs = await import('node:fs');

  const db = freshDb();
  const settings = settingsFor(db, {
    production: { voice: { provider: 'openai', openaiModel: 'tts-1', openaiVoice: 'nova' } },
  });

  const dir = `${process.env.ASM_DATA_DIR}/tts-cost-test`;
  fs.mkdirSync(dir, { recursive: true });

  // paidTts is called directly so we bypass normaliseWav (which needs real audio) and
  // inject a pricing stub so the test is not blocked by pricing.json having null rates.
  const jobs = [
    { sceneId: 's1', text: 'hello', raw: path.join(dir, 'raw_0.wav'), file: path.join(dir, 'voice_0.wav') },
    { sceneId: 's2', text: 'world', raw: path.join(dir, 'raw_1.wav'), file: path.join(dir, 'voice_1.wav') },
  ];

  let callCount = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    callCount += 1;
    if (callCount === 1) {
      // First scene: success — return minimal fake audio bytes.
      return new Response(Buffer.alloc(2000, 0xff), { status: 200 });
    }
    // Second scene: server error.
    return new Response('{}', { status: 500 });
  });

  const { paidTts } = await import('../src/media/tts.js');
  const noopSecrets = { has: () => true, get: async () => 'key-test' };
  const voice = { openaiModel: 'tts-1', openaiVoice: 'nova' };
  // Inject a non-null rate so the missing-price guard doesn't fire.
  const mockPricing = { openai_tts: { perMillionChars: 15 } };

  // This throws because scene 2 fails. We verify what was recorded before it threw.
  await assert.rejects(
    paidTts({ provider: 'openai', jobs, voice, db, secrets: noopSecrets, settings, jobId: null, contentId: null, _pricing: mockPricing }),
    /HTTP 500/
  );

  // Before the fix: recordCost was called only after ALL scenes succeeded — nothing recorded here.
  // After the fix: each successful scene is recorded immediately, so at least scene 1's cost appears.
  const costs = db.all("SELECT * FROM cost_ledger ORDER BY at");
  assert.ok(costs.length >= 1, `at least one cost record must exist for scene 1; got ${costs.length}`);
  assert.ok(costs[0].provider === 'openai', 'provider must be openai');

  db.close();
});

// ── #18: deadline survives until the body is read ────────────────────────────

test('#18: a response that sends headers but never ends the body fails at the deadline', { timeout: 2000 }, async (t) => {
  // Fake fetch: returns a Response whose body stream never closes.
  t.mock.method(globalThis, 'fetch', async () => {
    const stream = new ReadableStream({
      start() {
        // Never call controller.enqueue() or controller.close() — body hangs forever.
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/json' } });
  });

  // Before the fix the timer fires and aborts before res.json() finishes, but the timer is
  // cleared in the `finally` block (when headers arrive), so res.json() hangs forever.
  // After the fix the timer stays live until after res.json() and kills the hung read.
  await assert.rejects(
    openaiCompatibleStructured({
      baseUrl: 'https://api.example.test/v1',
      apiKey: 'sk',
      model: 'm',
      system: 's',
      user: 'u',
      schema,
      timeoutMs: 80,   // tiny deadline so the test finishes quickly
    }),
    (err) => {
      // The error should be an IntegrationError with "timeout" in the message.
      assert.match(err.message, /timeout|abort/i,
        `expected timeout/abort error, got: ${err.message}`);
      return true;
    }
  );
});

test('#18: a fast response still works after the fix (regression)', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    json(200, { choices: [{ message: { content: '{"title":"Fast"}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
  );
  const r = await openaiCompatibleStructured({ baseUrl: 'https://api.example.test/v1', apiKey: 'sk', model: 'm', system: 's', user: 'u', schema, timeoutMs: 5000 });
  assert.deepEqual(r.data, { title: 'Fast' });
});

// ── #18 (voice): every paid voice request carries a deadline, joined with the job's cancel ───────────────────────

test('#18: a paid voice request has its own deadline and stops when the job is cancelled', async () => {
  const { ttsRequestSignal } = await import('../src/media/tts.js');
  const { withJobContext } = await import('../src/core/job-context.js');
  // Outside a job: the deadline alone, and it fires.
  const lone = ttsRequestSignal(20);
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(lone.aborted, 'the deadline aborts a stalled request');
  // Inside a job: the job's cancel reaches the request before its deadline.
  const job = new AbortController();
  const inJob = await withJobContext({ signal: job.signal, active: true, ownsLease: () => true }, async () => ttsRequestSignal(60_000));
  assert.equal(inJob.aborted, false);
  job.abort(new Error('job cancelled'));
  assert.ok(inJob.aborted, "the job's cancel aborts the request");
});
import './helpers.js';
