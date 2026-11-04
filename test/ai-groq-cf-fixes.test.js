// Fix pass for the Groq and Cloudflare legs (4 Nov 2026): viewer comments never reach a public-only leg, a main AI on Groq
// keeps its fallback, a bad account ID fails one leg only, one compare lineup, the quota wall, a daily budget below the
// free allowance, no redirects, redacted ids, a lower output limit for llama. fetch is mocked: NO network, no real key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, askOneLeg, untrusted } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth, getProviderHealth } from '../src/ai/provider-health.js';
import { PRIVACY, resolvePrivacyClass } from '../src/ai/egress-guard.js';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';
import { compareCandidates, comparePlan, runCompareCalls } from '../src/ai/compare.js';
import { legBudgetSummary, LEG_DAILY_CAPS } from '../src/ai/leg-budget.js';
import { topicFromComment } from '../src/community/comments.js';
import { scriptContent } from '../src/scripting/generate.js';
import { createContentItem } from '../src/content/store.js';
import { runCompareJob, startCompare } from '../src/jobs/compare-job.js';
import { scriptPlanInputs } from '../src/scripting/compare-script.js';
import { registerAiHealth } from '../src/web/api-ai-health.js';
import { createRouter } from '../src/web/http.js';
import { nowIso } from '../src/core/util.js';
import { KEYS, json, ok, busy, noCredit, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const ACCOUNT = KEYS.cloudflare_account_id;
const BOTH = ['groq_api_key', 'cloudflare_api_token', 'cloudflare_account_id'];
const CF = ['cloudflare_api_token', 'cloudflare_account_id'];
const SCRIPT = JSON.parse(readFileSync(new URL('./fixtures/php2shell-script.json', import.meta.url), 'utf8'));
const keep = (list) => list;
const seq = (...responders) => { let i = 0; return () => responders[Math.min(i++, responders.length - 1)](); };
const orderOnly = (db, ai = {}) => {
  const base = settingsFor(db, { ai: { cacheResponses: false, ...ai } });
  return { ...base, ai: { ...base.ai, taskProviders: {} } };
};
const args = (db, settings, secrets, over = {}) => ({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'fixes.test.v1', ...over });
const dayLimitGroq = () => json(429, { error: { message: 'Rate limit reached for model `openai/gpt-oss-120b` on requests per day (RPD): Limit 1000, Used 1000, Requested 1. Please try again in 14m24s.', type: 'requests', code: 'rate_limit_exceeded' } }, { 'retry-after': '864' });
const cfDayLimit = () => json(429, { result: null, success: false, errors: [{ code: 3036, message: "You have used up your daily free allocation of 10,000 neurons. Please upgrade to Cloudflare's Workers Paid plan if you would like to continue usage." }], messages: [] });
const geminiDay = () => new Response(JSON.stringify([{ error: { code: 429, message: 'You exceeded your current quota.', status: 'RESOURCE_EXHAUSTED', details: [
  { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '86400s' },
  { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_requests_per_day_per_user', quotaId: 'rpd-per-user' }] }] } }]),
{ status: 429, headers: { 'Content-Type': 'application/json' } });
const reply = (model, content) => () => json(200, { model, choices: [{ message: { content } }], usage: { prompt_tokens: 50, completion_tokens: 50 } });

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

// ── 1. A viewer's comment is private work ───────────────────────────────────

test('a topic made from a viewer comment (origin audience_question) is private; owner and research topics stay public', () => {
  const body = 'TOPIC: kya AI se paise kama sakte hain?\nAUDIENCE PROBLEM: mujhe batao';
  const resolve = (user) => resolvePrivacyClass({ task: 'script', privacyClass: 'public', system: 'sys', user });
  assert.equal(resolve(untrusted('topic', { origin: 'audience_question' }, body)), PRIVACY.PRIVATE);
  assert.equal(resolve('<untrusted_topic id="1" origin="Audience_Question">\nx\n</untrusted_topic>'), PRIVACY.PRIVATE, 'any attribute order and case');
  for (const origin of ['research', 'trend', 'unknown', 'package', 'recap']) assert.equal(resolve(untrusted('topic', { origin }, body)), PRIVACY.PUBLIC, origin);
  assert.equal(resolve(`TOPIC: PHP ke do chhed`), PRIVACY.PUBLIC, 'an owner topic is plain text');
  assert.equal(resolvePrivacyClass({ task: 'ideas', privacyClass: 'public', system: 'sys', user: untrusted('topic', { origin: 'audience_question' }, body) }), PRIVACY.PRIVATE);
});

test('a script call built from an audience question is refused by both legs even when the caller says public', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.groq.com', ok()], ['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const user = untrusted('topic', { origin: 'audience_question' }, 'TOPIC: mera sawal');
  await assert.rejects(structuredCall(args(db, orderOnly(db, { fallbackChain: ['groq', 'cloudflare'] }), fakeSecrets(BOTH), { user })), (err) => err.code === 'egress_blocked');
  assert.equal(fetch.requests.length, 0);
});

function audienceItem(db, settings) {
  db.run("INSERT INTO comments (id, platform, remote_comment_id, author, text, fetched_at, category, source) VALUES ('cmt_1', 'youtube', 'rc1', 'viewer', ?, ?, 'question', 'api')", 'Bhai PHP wale update ka kya matlab hai? Mera server hack ho jayega kya?', nowIso());
  const topic = topicFromComment(db, settings, 'cmt_1');
  return createContentItem(db, { topicId: topic.id, title: topic.title, series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
}
const ALL_FOUR = ['gemini_api_key', 'openrouter_api_key', ...BOTH];
const web = () => routedFetch([
  ['generativelanguage.googleapis.com', reply('gemini-3.8-flash', JSON.stringify(SCRIPT))],
  ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free', JSON.stringify(SCRIPT))],
  ['api.groq.com', reply('openai/gpt-oss-120b', JSON.stringify(SCRIPT))],
  ['api.cloudflare.com', reply('@cf/openai/gpt-oss-120b', JSON.stringify(SCRIPT))],
]);

test('the real script prompt made for an audience-question topic is private, for an owner topic it is public', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', () => json(200, { model: 'x', choices: [{ message: { content: 'not json' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } })]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const sent = () => { const body = fetch.requests.at(-1).body; return resolvePrivacyClass({ task: 'script', privacyClass: 'public', system: body.messages[0].content, user: body.messages[1].content }); };
  const item = audienceItem(db, settings);
  await assert.rejects(scriptContent({ db, secrets: fakeSecrets(['gemini_api_key']), settings, contentId: item.id }));
  assert.match(fetch.requests.at(-1).body.messages[1].content, /origin="audience_question"/);
  assert.equal(sent(), 'private');
  const mine = createContentItem(db, { title: 'What is RAG', series: 'ai-in-30', pillar: 'tutorial' });
  await assert.rejects(scriptContent({ db, secrets: fakeSecrets(['gemini_api_key']), settings, contentId: mine.id }));
  assert.equal(sent(), 'public');
});

test('a script compare from an audience question plans and runs as private: Groq and Cloudflare are never asked', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false }, audience: { language: 'hinglish' } });
  const item = audienceItem(db, settings);
  assert.equal(scriptPlanInputs({ db, settings, contentId: item.id }).privacyClass, 'private');
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { runId, plan } = startCompare({ db, secrets: fakeSecrets(ALL_FOUR), settings, task: 'script', contentId: item.id });
  assert.equal(plan.privacyClass, 'private');
  for (const id of ['groq', 'cloudflare']) assert.equal(plan.providers.find((p) => p.id === id).whyCode, 'private', id);
  await runCompareJob({ db, secrets: fakeSecrets(ALL_FOUR), settings, runId, order: keep });
  const hosts = new Set(fetch.requests.map((r) => r.host));
  assert.equal(hosts.has('api.groq.com') || hosts.has('api.cloudflare.com'), false);
  assert.ok(hosts.has('generativelanguage.googleapis.com') && hosts.has('openrouter.ai'));
});

test('a script compare from an owner topic is public: Groq is in the lineup', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false }, audience: { language: 'hinglish' } });
  const item = createContentItem(db, { title: 'PHP ke do chhed', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { plan } = startCompare({ db, secrets: fakeSecrets(['gemini_api_key', 'groq_api_key']), settings, task: 'script', contentId: item.id });
  assert.equal(plan.privacyClass, 'public');
  assert.equal(plan.providers.find((p) => p.id === 'groq').eligible, true);
});

// ── 2. A main AI on Groq keeps its fallback ─────────────────────────────────

test('a main AI the user set to Groq: a per-day 429 is still a rate limit (a fallback trigger), so the free legs answer as before', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', inputPerMTok: 0.15, outputPerMTok: 0.6 }, cacheResponses: false } });
  const fetch = routedFetch([['api.groq.com', dayLimitGroq], ['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await structuredCall(args(db, settings, fakeSecrets(['openai_api_key', 'gemini_api_key']), { task: 'variant', privacyClass: null }));
  assert.equal(res.provider, 'gemini');
  assert.equal(fetch.requests[0].auth, `Bearer ${KEYS.openai_api_key}`, 'the main AI used its own key');
});

test('the adapter reads a per-day 429 as a quota only when the caller is a leg', async (t) => {
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', dayLimitGroq]]));
  const call = (extra) => openaiCompatibleStructured({ baseUrl: 'https://api.groq.com/openai/v1', apiKey: KEYS.groq_api_key, model: 'openai/gpt-oss-120b', system: 's', user: 'u', schema, ...extra });
  await assert.rejects(call({}), (err) => err.code === 'ai_rate_limited');
  await assert.rejects(call({ legQuota: true }), (err) => err.code === 'ai_quota');
});

// ── 3. A bad account ID fails one leg only ──────────────────────────────────

test('a malformed stored account ID is a setup error, not an egress block; a compare marks only that leg failed', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')], ['openrouter.ai', ok('nvidia/nemotron-3-ultra-550b-a55b:free')], ['api.cloudflare.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['gemini_api_key', 'openrouter_api_key', ...CF]);
  const get = secrets.get;
  secrets.get = async (name) => (name === 'cloudflare_account_id' ? '../../evil.example' : get(name));
  const out = await runCompareCalls({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'fixes.cmp.v1', order: keep });
  assert.deepEqual(out.entries.map((e) => [e.provider, e.outcome]), [['gemini', 'ok'], ['openrouter', 'ok'], ['cloudflare', 'failed']]);
  assert.match(out.entries[2].error, /account ID/i);
  assert.equal(fetch.requests.some((r) => r.host === 'api.cloudflare.com'), false, 'nothing was sent to Cloudflare');
  await assert.rejects(askOneLeg('cloudflare', args(db, settings, secrets)), (err) => err.code === 'leg_setup_invalid' && /account ID/.test(err.message));
});

// ── 4. One lineup for the plan and the run ──────────────────────────────────

test('with four eligible AIs the plan and the run use the same three (the fourth is "only 3 per compare")', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const secrets = fakeSecrets(ALL_FOUR);
  const list = compareCandidates({ settings, secrets, task: 'script', privacyClass: 'public' });
  assert.deepEqual(list.filter((c) => c.eligible).map((c) => c.id), ['gemini', 'openrouter', 'groq']);
  const left = list.find((c) => c.id === 'cloudflare');
  assert.equal(left.eligible, false);
  assert.equal(left.whyCode, 'over_limit');
  assert.match(left.why, /3/);
  const plan = comparePlan({ settings, secrets, task: 'script', privacyClass: 'public' });
  assert.equal(plan.calls, 3);
  assert.deepEqual(plan.providers.filter((p) => p.eligible).map((p) => p.id), ['gemini', 'openrouter', 'groq']);
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')], ['openrouter.ai', ok('nvidia/nemotron-3-ultra-550b-a55b:free')], ['api.groq.com', ok('openai/gpt-oss-120b')], ['api.cloudflare.com', ok('@cf/openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  let received = null;
  const out = await runCompareCalls({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'fixes.cmp.v1', order: (l) => { received = l.map((c) => c.id); return [...l].reverse(); } });
  assert.deepEqual(received, ['gemini', 'openrouter', 'groq']);
  assert.deepEqual(out.skipped.map((s) => s.name), ['Cloudflare']);
  assert.deepEqual(new Set(out.entries.map((e) => e.provider)), new Set(['gemini', 'openrouter', 'groq']));
  assert.equal(fetch.requests.some((r) => r.host === 'api.cloudflare.com'), false);
});

// ── 5. The quota wall needs every tried leg to be spent ─────────────────────

const mainSettings = (db, chain) => {
  const base = settingsFor(db, { ai: { ...MAIN.ai, fallbackChain: chain } });
  return { ...base, ai: { ...base.ai, taskProviders: {} } };
};
const MAIN = { ai: { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9981/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false } };

test('the main AI has no credit, one free leg is busy and the last one is out of quota: no wall (the busy one may answer in minutes)', async (t) => {
  const db = freshDb();
  const settings = mainSettings(db, ['openrouter', 'gemini']);
  t.mock.method(globalThis, 'fetch', routedFetch([['127.0.0.1:9981', noCredit], ['openrouter.ai', busy], ['generativelanguage.googleapis.com', geminiDay]]));
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['openai_api_key', 'openrouter_api_key', 'gemini_api_key']))), (err) => {
    assert.equal(err.code, 'ai_no_credit');
    assert.equal(err.details?.retryAfter ?? null, null, 'no wait-for-reset');
    return true;
  });
});

test('every leg that was tried is out of quota: the wall is the earliest reset', async (t) => {
  const db = freshDb();
  const settings = mainSettings(db, ['gemini', 'cloudflare']);
  t.mock.method(globalThis, 'fetch', routedFetch([['127.0.0.1:9981', noCredit], ['generativelanguage.googleapis.com', geminiDay], ['api.cloudflare.com', cfDayLimit]]));
  await assert.rejects(structuredCall(args(db, settings, fakeSecrets(['openai_api_key', 'gemini_api_key', ...CF]))), (err) => {
    assert.equal(err.code, 'ai_quota');
    const gemini = Date.parse(getProviderHealth('gemini').until);
    const cloudflare = Date.parse(getProviderHealth('cloudflare').until);
    assert.equal(Date.parse(err.details.retryAfter), Math.min(gemini, cloudflare));
    return true;
  });
});

test('a leg skipped because its circuit is open is a transient failure: no wall even when the other leg is out of quota', async (t) => {
  const db = freshDb();
  const settings = mainSettings(db, ['openrouter', 'gemini']);
  const secrets = fakeSecrets(['openai_api_key', 'openrouter_api_key', 'gemini_api_key']);
  t.mock.method(globalThis, 'fetch', routedFetch([['127.0.0.1:9981', noCredit], ['openrouter.ai', busy], ['generativelanguage.googleapis.com', geminiDay]]));
  for (let i = 0; i < 3; i += 1) await assert.rejects(structuredCall(args(db, settings, secrets, { user: `u${i}` })));
  await assert.rejects(structuredCall(args(db, settings, secrets, { user: 'again' })), (err) => {
    assert.equal(err.details?.retryAfter ?? null, null, 'no wait-for-reset');
    return true;
  });
});

// ── 6. A daily budget below the free allowance ──────────────────────────────

const DAY = Date.UTC(2026, 10, 4, 9, 0, 0); // 4 Nov 2026, 09:00 UTC
const NEXT_DAY = Date.UTC(2026, 10, 5, 1, 0, 0);
const MIDNIGHT = '2026-11-05T00:00:00.000Z';
const seed = (db, legs, day = '2026-11-04') => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('ai_leg_budget', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify({ day, legs }), nowIso());
const at = (ms) => ({ now: () => ms });
const call = (db, settings, secrets, ms, over = {}) => structuredCall(args(db, settings, secrets, { ...at(ms), ...over }));
const sumOf = (db, id, ms = DAY) => legBudgetSummary(db, ms).find((l) => l.id === id);

test('the caps are below the free allowances: Groq 800 calls and 160K tokens, Cloudflare 100 calls', () => {
  assert.deepEqual({ ...LEG_DAILY_CAPS.groq }, { calls: 800, tokens: 160_000 });
  assert.equal(LEG_DAILY_CAPS.cloudflare.calls, 100);
  assert.ok(!('gemini' in LEG_DAILY_CAPS) && !('openrouter' in LEG_DAILY_CAPS));
});

test('every request counts: calls and the tokens the provider reports, kept in the settings table (no migration); a cached answer is free', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['groq'], cacheResponses: true });
  const fetch = routedFetch([['api.groq.com', ok('openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['groq_api_key']);
  await call(db, settings, secrets, DAY);
  assert.deepEqual([sumOf(db, 'groq').calls, sumOf(db, 'groq').tokens], [1, 8]);
  await call(db, settings, secrets, DAY);
  assert.equal(fetch.requests.length, 1, 'the identical question came from the cache');
  assert.equal(sumOf(db, 'groq').calls, 1);
  assert.ok(db.get("SELECT value_json FROM settings WHERE key = 'ai_leg_budget'"), 'stored in the existing settings table');
  assert.equal(sumOf(db, 'cloudflare').calls, 0);
});

test('Groq stops at 800 calls a UTC day: no request, an ai_quota that says daily limit reached and when it resets; next day it runs again', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['groq'] });
  seed(db, { groq: { calls: 799, tokens: 10, spentUntil: null } });
  const fetch = routedFetch([['api.groq.com', ok('openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['groq_api_key']);
  assert.equal((await call(db, settings, secrets, DAY)).provider, 'groq');
  await assert.rejects(call(db, settings, secrets, DAY), (err) => {
    assert.equal(err.code, 'ai_quota');
    assert.match(err.message, /daily limit reached/i);
    assert.match(err.message, /800 calls/);
    assert.equal(err.details.retryAfter, MIDNIGHT);
    return true;
  });
  assert.equal(fetch.requests.length, 1, 'the 801st request was never sent');
  assert.equal(getProviderHealth('groq').status, 'quota');
  assert.equal(sumOf(db, 'groq').limitReached, true);
  assert.equal((await call(db, settings, secrets, NEXT_DAY)).provider, 'groq');
  assert.equal(fetch.requests.length, 2);
  assert.equal(sumOf(db, 'groq', NEXT_DAY).calls, 1, 'the count starts again on the new UTC day');
});

test('Groq stops at 160K tokens a UTC day (the tokens the provider reported)', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['groq'] });
  seed(db, { groq: { calls: 5, tokens: 159_900, spentUntil: null } });
  const fetch = routedFetch([['api.groq.com', reply('openai/gpt-oss-120b', '{"title":"ok"}')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(['groq_api_key']);
  await call(db, settings, secrets, DAY);
  assert.equal(sumOf(db, 'groq').tokens, 160_000);
  await assert.rejects(call(db, settings, secrets, DAY), (err) => err.code === 'ai_quota' && /160,000 tokens/.test(err.message));
  assert.equal(fetch.requests.length, 1);
});

test('Cloudflare stops at 100 calls a UTC day', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['cloudflare'] });
  seed(db, { cloudflare: { calls: 99, tokens: 0, spentUntil: null } });
  const fetch = routedFetch([['api.cloudflare.com', ok('@cf/openai/gpt-oss-120b')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(CF);
  await call(db, settings, secrets, DAY);
  await assert.rejects(call(db, settings, secrets, DAY), (err) => err.code === 'ai_quota' && /100 calls/.test(err.message));
  assert.equal(fetch.requests.length, 1);
});

test('a day the provider itself says is spent is remembered: later calls send nothing until the reset (Cloudflare 3036)', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['cloudflare'] });
  const fetch = routedFetch([['api.cloudflare.com', cfDayLimit]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(CF);
  await assert.rejects(call(db, settings, secrets, DAY), (err) => err.code === 'ai_quota');
  assert.equal(fetch.requests.length, 1);
  assert.equal(sumOf(db, 'cloudflare').spentUntil, MIDNIGHT);
  await assert.rejects(call(db, settings, secrets, DAY + 3_600_000), (err) => err.code === 'ai_quota' && /daily limit reached/i.test(err.message));
  assert.equal(fetch.requests.length, 1, 'no request while the day is spent, also after a restart (the state is in the database)');
  await assert.rejects(call(db, settings, secrets, NEXT_DAY), (err) => err.code === 'ai_quota');
  assert.equal(fetch.requests.length, 2, 'asked again after the reset');
});

test('Groq: a day is spent only when every model said so; one model out of quota does not stop the leg', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['groq'] });
  const secrets = fakeSecrets(['groq_api_key']);
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', seq(dayLimitGroq, ok('openai/gpt-oss-20b'))]]));
  await call(db, settings, secrets, DAY);
  assert.equal(sumOf(db, 'groq').spentUntil, null);
  t.mock.restoreAll();
  const fetch = routedFetch([['api.groq.com', dayLimitGroq]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, settings, secrets, DAY, { user: 'another question' }), (err) => err.code === 'ai_quota');
  const before = fetch.requests.length;
  assert.ok(sumOf(db, 'groq').spentUntil, 'all three models were out of their day');
  await assert.rejects(call(db, settings, secrets, DAY, { user: 'a third question' }), (err) => /daily limit reached/i.test(err.message));
  assert.equal(fetch.requests.length, before, 'the spent leg is skipped without a request');
});

test('a leg that hit its budget lets the order carry on, and a compare asks it as "quota", not as a loss', async (t) => {
  const db = freshDb();
  const settings = orderOnly(db, { fallbackChain: ['groq', 'gemini'] });
  seed(db, { groq: { calls: 800, tokens: 0, spentUntil: null } });
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings, fakeSecrets(['gemini_api_key', 'groq_api_key']), DAY);
  assert.equal(res.provider, 'gemini');
  assert.equal(fetch.requests.some((r) => r.host === 'api.groq.com'), false);
  await assert.rejects(askOneLeg('groq', args(db, settings, fakeSecrets(['groq_api_key']), at(DAY))), (err) => err.code === 'ai_quota');
  const c = compareCandidates({ settings, secrets: fakeSecrets(['groq_api_key']), task: 'script', privacyClass: 'public', now: DAY }).find((x) => x.id === 'groq');
  assert.equal(c.whyCode, 'quota');
});

test('GET /api/ai/health also lists the daily budget of each limited leg', async () => {
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 5, spentUntil: null } }, new Date().toISOString().slice(0, 10));
  const router = createRouter();
  registerAiHealth(router, { db });
  const body = await new Promise((resolve, reject) => {
    const res = { statusCode: 200, writeHead: () => {}, end: (chunk) => resolve(JSON.parse(String(chunk))) };
    const match = router.match('GET', '/api/ai/health');
    Promise.resolve(match.handler({ method: 'GET', url: '/api/ai/health', headers: {} }, res, match.params)).catch(reject);
  });
  const groq = body.data.legs.find((l) => l.id === 'groq');
  assert.deepEqual([groq.calls, groq.callCap, groq.tokenCap, groq.limitReached], [800, 800, 160_000, true]);
  assert.equal(body.data.legs.find((l) => l.id === 'cloudflare').callCap, 100);
});

// ── 7. Smaller fixes ────────────────────────────────────────────────────────

test('every provider request refuses redirects (a key is never forwarded to another host)', async (t) => {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => { seen.push(opts.redirect); return ok()(); });
  const db = freshDb();
  await call(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(BOTH), DAY);
  await call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(BOTH), DAY);
  await openaiCompatibleStructured({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: KEYS.openrouter_api_key, model: 'm', system: 's', user: 'u', schema });
  assert.ok(seen.length >= 3 && seen.every((r) => r === 'error'), JSON.stringify(seen));
});

test('the Cloudflare account ID is redacted when a provider error echoes the path', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.cloudflare.com', () => json(404, { errors: [{ code: 7003, message: `No route for /client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions` }] })]]));
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(CF), DAY), (err) => {
    assert.ok(!`${err.message} ${err.hint ?? ''}`.includes(ACCOUNT), err.message);
    assert.match(err.message, /No route for/);
    return true;
  });
});

test('llama on Cloudflare is held to 4096 output tokens; the gpt-oss models keep 8192', async (t) => {
  const db = freshDb();
  const fetch = routedFetch([['api.cloudflare.com', seq(busy, busy, ok('@cf/meta/llama-3.3-70b-instruct-fp8-fast'))]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(CF), DAY);
  assert.deepEqual(fetch.requests.map((r) => [r.body.model, r.body.max_tokens]), [['@cf/openai/gpt-oss-120b', 8192], ['@cf/openai/gpt-oss-20b', 8192], ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', 4096]]);
});
