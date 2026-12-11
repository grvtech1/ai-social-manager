// Core of the script A/B harness: parse the cases, build prompt A and B, call an INJECTED model function, validate with
// the script schema, score. No network, no database, no keys here: the caller passes `callModel`.
//   callModel({ system, user, schema, schemaName, arm, caseId }) -> { data, provider, model }
import { z } from 'zod';
import { aiPrompts, aiScriptSchema, SCRIPT_SCHEMA_NAME } from '../../src/scripting/generate.js';
import { scoreScript } from './script-ab-detect.mjs';

export const MAX_CASES = 40;
const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 8000;
const DEFAULT_MAX_CONSECUTIVE_SKIPS = 4;
const MEMORY = Object.freeze({ notes: '', doList: [], avoidList: [], vocabulary: [] });
const SERIES = Object.freeze({ name: 'Script A/B test', format: 'explainer' });

const caseSchema = z.object({
  id: z.string().min(1).max(60),
  title: z.string().trim().min(3, 'title is too short').max(200),
  pillar: z.string().max(60).optional(),
  language: z.enum(['en', 'hi', 'hinglish']).optional(),
  sources: z.array(z.object({ publisher: z.string().max(100), title: z.string().max(200), url: z.string().max(300).optional() })).max(8).optional(),
});

/** { cases, dropped }: the validated cases, at most MAX_CASES (the rest are dropped and counted). */
export function parseCases(input) {
  if (!Array.isArray(input)) throw new Error('The cases file must hold a JSON array of { id, title, ... }');
  if (!input.length) throw new Error('The cases file has no cases');
  const parsed = z.array(caseSchema).safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`Bad case at ${issue.path.join('.')}: ${issue.message}`);
  }
  const ids = parsed.data.map((c) => c.id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) throw new Error(`Duplicate case id "${twice}"`);
  return { cases: parsed.data.slice(0, MAX_CASES), dropped: Math.max(0, parsed.data.length - MAX_CASES) };
}

const sourcesOf = (c) => (c.sources ?? []).map((s, i) => ({ id: `s${i + 1}`, url: s.url ?? null, publisher: s.publisher, title: s.title, publishedAt: null, retrievedAt: null, evidenceId: null, verifiedAt: null }));

/** The prompts of both arms for one case: the same inputs, only `craft` differs. */
export function buildArmPrompts(testCase, settings) {
  const base = {
    settings, memory: MEMORY, series: SERIES, idea: null, experiment: null, instructions: null,
    topic: { title: testCase.title, pillar: testCase.pillar ?? 'tools', origin: 'manual' },
    sources: sourcesOf(testCase),
    language: testCase.language ?? 'hinglish',
  };
  return { A: aiPrompts(base), B: aiPrompts({ ...base, craft: 'v2' }) };
}

const isBusy = (err) => err?.status === 429 || err?.status === 503 || err?.retryable === true || err?.code === 'ai_rate_limited';
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const skipped = (error, attempts) => ({ status: 'skipped', script: null, score: null, provider: null, model: null, error, attempts });

async function askWithRetries(request, { callModel, sleep, retries, retryDelayMs }) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    try {
      return { answer: await callModel(request), attempts: attempt };
    } catch (err) {
      if (err?.code === 'free_only_refused') throw err; // never swallowed: the zero-spend rule
      lastErr = err;
      if (!isBusy(err) || attempt > retries) return { error: String(err?.message ?? err).slice(0, 200), attempts: attempt };
      await sleep(retryDelayMs * attempt);
    }
  }
  return { error: String(lastErr?.message ?? lastErr).slice(0, 200), attempts: retries + 1 };
}

async function runArm(arm, prompts, testCase, ctx) {
  const { system, user } = prompts[arm];
  const got = await askWithRetries({ system, user, schema: aiScriptSchema, schemaName: SCRIPT_SCHEMA_NAME, arm, caseId: testCase.id }, ctx);
  if (!got.answer) return skipped(got.error, got.attempts);
  const valid = aiScriptSchema.safeParse(got.answer.data);
  const base = { provider: got.answer.provider ?? null, model: got.answer.model ?? null, attempts: got.attempts };
  if (!valid.success) {
    const issue = valid.error.issues[0];
    return { status: 'invalid', script: null, score: null, ...base, error: `schema: ${issue.path.join('.') || '(root)'} ${issue.message}`.slice(0, 200) };
  }
  return { status: 'ok', script: valid.data, score: scoreScript(valid.data, { wordsPerSecond: ctx.wordsPerSecond }), ...base, error: null };
}

const notRun = () => ({ status: 'not_run', script: null, score: null, provider: null, model: null, error: null, attempts: 0 });

/**
 * Run every case one at a time (A then B), waiting `delayMs` between calls. A busy answer (429/503) is retried at most
 * `retries` times with a growing wait, then the arm is skipped; after `maxConsecutiveSkips` skipped arms in a row the
 * run stops and the rest is marked not_run. A free-only refusal from callModel rejects the whole run.
 */
export async function runAb({ cases, callModel, settings, delayMs = 0, sleep = realSleep, retries = DEFAULT_RETRIES, retryDelayMs = DEFAULT_RETRY_DELAY_MS, maxConsecutiveSkips = DEFAULT_MAX_CONSECUTIVE_SKIPS, onProgress = () => {} }) {
  const ctx = { callModel, sleep, retries, retryDelayMs, wordsPerSecond: settings.production.wordsPerSecond };
  const results = [];
  let streak = 0;
  let calls = 0;
  let stoppedEarly = null;
  for (const testCase of cases) {
    if (stoppedEarly) {
      results.push({ id: testCase.id, title: testCase.title, A: notRun(), B: notRun() });
      continue;
    }
    const prompts = buildArmPrompts(testCase, settings);
    const done = {};
    for (const arm of ['A', 'B']) {
      if (calls > 0 && delayMs > 0) await sleep(delayMs);
      calls += 1;
      done[arm] = await runArm(arm, prompts, testCase, ctx);
      streak = done[arm].status === 'skipped' ? streak + 1 : 0;
      onProgress({ caseId: testCase.id, arm, status: done[arm].status });
    }
    results.push({ id: testCase.id, title: testCase.title, A: done.A, B: done.B });
    if (streak >= maxConsecutiveSkips) stoppedEarly = `stopped after ${streak} skipped arms in a row (the free models look busy or down)`;
  }
  return { cases: results, meta: { calls, stoppedEarly, wordsPerSecond: ctx.wordsPerSecond } };
}
