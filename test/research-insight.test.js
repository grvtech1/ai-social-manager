// C7: src/research/insight.js — one batched AI call per day for the daily top 10.
// Rules (all enforced by tests):
//   - Free providers only: skip when settings.ai.provider is 'anthropic' or 'openai_compatible'
//   - Quota / busy / any error → return empty Map, never throw
//   - Model output is untrusted: length-capped at 200 chars, returned as plain text
//   - Inject structuredCall in tests (no network)
// RED written first — will fail until src/research/insight.js exists.
import test from 'node:test';
import assert from 'node:assert/strict';

// fetchInsights(topics, { settings, structuredCall }) → Map<id, insightText>
const { fetchInsights } = await import('../src/research/insight.js');

const NOW = new Date('2026-11-29T09:00:00Z');

const freeSettings = { ai: { provider: 'template', freeFallbacks: true } };
const paidSettings = { ai: { provider: 'anthropic', freeFallbacks: false } };

const topic = (id, title) => ({ id, title, evidenceIds: ['ev1', 'ev2'], demand: {}, evidence: [] });

test('returns empty Map when no topics are given', async () => {
  const result = await fetchInsights([], { settings: freeSettings, structuredCall: async () => ({ data: { insights: [] } }) });
  assert.equal(result.size, 0);
});

test('returns empty Map when settings.ai.provider is a paid provider (anthropic)', async () => {
  let called = false;
  const result = await fetchInsights([topic('t1', 'AI tricks')], {
    settings: paidSettings,
    structuredCall: async () => { called = true; return { data: { insights: ['some insight'] } }; },
  });
  assert.equal(result.size, 0, 'paid provider → no AI call');
  assert.equal(called, false, 'structuredCall must not be invoked for paid provider');
});

test('returns empty Map when settings.ai.provider is openai_compatible', async () => {
  const oc = { ai: { provider: 'openai_compatible', freeFallbacks: false } };
  const result = await fetchInsights([topic('t1', 'AI tricks')], {
    settings: oc,
    structuredCall: async () => { throw new Error('should not be called'); },
  });
  assert.equal(result.size, 0);
});

test('a billed Gemini key (gemini.freeTier false) is a paid main AI: no call (the Rs 0 rule)', async () => {
  const billed = { ai: { provider: 'gemini', freeFallbacks: true, gemini: { freeTier: false } } };
  let called = false;
  const result = await fetchInsights([topic('t1', 'AI tricks')], {
    settings: billed,
    structuredCall: async () => { called = true; return { data: { insights: ['some insight'] } }; },
  });
  assert.equal(result.size, 0);
  assert.equal(called, false, 'structuredCall must not be invoked with a billed Gemini key');
});

test('a free Gemini key (gemini.freeTier true) still gets its insight', async () => {
  const free = { ai: { provider: 'gemini', freeFallbacks: true, gemini: { freeTier: true } } };
  const result = await fetchInsights([topic('t1', 'AI tricks')], { settings: free, structuredCall: async () => ({ data: { insights: ['ok'] } }) });
  assert.equal(result.size, 1);
});

test('without an injected call it uses the app\'s real AI call (never "structuredCall is not a function"), and a failure is logged', async () => {
  const free = { ai: { provider: 'gemini', freeFallbacks: true, gemini: { freeTier: true } } };
  const lines = [];
  // db and secrets are absent, so the real call fails before any network request; what matters is which function ran.
  const result = await fetchInsights([topic('t1', 'AI tricks')], { settings: free, log: (m) => lines.push(String(m)) });
  assert.equal(result.size, 0);
  assert.ok(lines.length > 0, 'the failure is logged, not swallowed');
  assert.ok(!lines.some((l) => /is not a function/.test(l)), `the real AI call ran: ${lines.join(' | ')}`);
});

test('returns empty Map when freeFallbacks is disabled', async () => {
  const noFree = { ai: { provider: 'template', freeFallbacks: false } };
  const result = await fetchInsights([topic('t1', 'AI tricks')], {
    settings: noFree,
    structuredCall: async () => { throw new Error('should not be called'); },
  });
  assert.equal(result.size, 0);
});

test('calls structuredCall and returns insights keyed by topic id', async () => {
  const topics = [topic('t1', 'Gemini tricks'), topic('t2', 'ChatGPT features')];
  const result = await fetchInsights(topics, {
    settings: freeSettings,
    structuredCall: async ({ user }) => {
      assert.ok(user.includes('Gemini tricks'), 'prompt includes topic title');
      return { data: { insights: ['Gemini lets viewers save an hour a week.', 'ChatGPT reads documents so you skip the scroll.'] } };
    },
  });
  assert.equal(result.size, 2);
  assert.equal(result.get('t1'), 'Gemini lets viewers save an hour a week.');
  assert.equal(result.get('t2'), 'ChatGPT reads documents so you skip the scroll.');
});

test('caps model output at 200 characters and trims it', async () => {
  const long = 'x'.repeat(300);
  const topics = [topic('t1', 'AI topic')];
  const result = await fetchInsights(topics, {
    settings: freeSettings,
    structuredCall: async () => ({ data: { insights: [long] } }),
  });
  const text = result.get('t1');
  assert.ok(text, 'insight present');
  assert.ok(text.length <= 200, `capped to 200 chars; got ${text.length}`);
});

test('quota / busy error → empty Map, never throws', async () => {
  const topics = [topic('t1', 'AI topic')];
  let threw = false;
  let result;
  try {
    result = await fetchInsights(topics, {
      settings: freeSettings,
      structuredCall: async () => { throw new Error('quota exhausted'); },
    });
  } catch {
    threw = true;
  }
  assert.equal(threw, false, 'fetchInsights must not throw on AI error');
  assert.equal(result.size, 0, 'returns empty Map on error');
});

test('malformed response (non-array) → empty Map', async () => {
  const topics = [topic('t1', 'AI topic')];
  const result = await fetchInsights(topics, {
    settings: freeSettings,
    structuredCall: async () => ({ data: { insights: 'oops not an array' } }),
  });
  assert.equal(result.size, 0);
});

test('topics with no insight (null/missing in array) are silently skipped', async () => {
  const topics = [topic('t1', 'AI 1'), topic('t2', 'AI 2'), topic('t3', 'AI 3')];
  const result = await fetchInsights(topics, {
    settings: freeSettings,
    structuredCall: async () => ({ data: { insights: ['Good insight.', null, ''] } }),
  });
  assert.equal(result.has('t1'), true);
  assert.equal(result.has('t2'), false, 'null entry skipped');
  assert.equal(result.has('t3'), false, 'empty string skipped');
});

test('asks for a JSON object { insights: [...] } (providers in JSON mode return an object, never a bare array)', async () => {
  const { z } = await import('zod');
  let schema = null;
  const result = await fetchInsights([topic('t1', 'AI 1'), topic('t2', 'AI 2')], {
    settings: freeSettings,
    structuredCall: async (args) => { schema = args.schema; return { data: { insights: ['One.', 'Two.'] } }; },
  });
  assert.equal(z.toJSONSchema(schema).type, 'object', 'the schema root is an object');
  assert.equal(result.get('t1'), 'One.');
  assert.equal(result.get('t2'), 'Two.');
});
