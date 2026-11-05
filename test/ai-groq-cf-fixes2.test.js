// Second fix pass for the Groq and Cloudflare legs (4 Nov 2026): idea prompts never list a viewer comment, the transient error
// beats a midnight wait, Neurons cap for Cloudflare, a budget that survives odd state and parallel calls, compare and picks
// respect the budget, redaction of the stored account ID only, redirects refused on the two legs only. NO network, no real key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, forgetLegFailures } from '../src/ai/llm.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { resolvePrivacyClass } from '../src/ai/egress-guard.js';
import { openaiCompatibleStructured } from '../src/ai/openai-compatible.js';
import { compareCandidates, runCompareCalls } from '../src/ai/compare.js';
import { errorKind } from '../src/ai/pick-note.js';
import { providerById } from '../src/ai/provider-registry.js';
import { LEG_DAILY_CAPS, legBudgetSummary, neuronsFor } from '../src/ai/leg-budget.js';
import { ideaDraftInputs, ideaPrompts } from '../src/research/idea-refill.js';
import { topicFromComment } from '../src/community/comments.js';
import { SECRET_DEFS } from '../src/core/secrets.js';
import { AI_LEGS } from '../public/js/views/ai-provider-fields.js';
import { AppError } from '../src/core/errors.js';
import { nowIso } from '../src/core/util.js';
import { KEYS, json, ok, busy, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const schema = z.object({ title: z.string() });
const ACCOUNT = KEYS.cloudflare_account_id;
const CF = ['cloudflare_api_token', 'cloudflare_account_id'];
const BOTH = ['groq_api_key', ...CF];
const orderOnly = (db, ai = {}) => {
  const base = settingsFor(db, { ai: { cacheResponses: false, ...ai } });
  return { ...base, ai: { ...base.ai, taskProviders: {} } };
};
const args = (db, settings, secrets, over = {}) => ({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'fixes2.test.v1', ...over });
const DAY = Date.UTC(2026, 10, 4, 9, 0, 0);
const NEXT_DAY = Date.UTC(2026, 10, 5, 1, 0, 0);
const MIDNIGHT = '2026-11-05T00:00:00.000Z';
const at = (ms) => ({ now: () => ms });
const call = (db, settings, secrets, ms, over = {}) => structuredCall(args(db, settings, secrets, { ...at(ms), ...over }));
const seed = (db, legs, day = '2026-11-04') => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('ai_leg_budget', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify({ day, legs }), nowIso());
const seedRaw = (db, text) => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('ai_leg_budget', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", text, nowIso());
const sumOf = (db, id, ms = DAY) => legBudgetSummary(db, ms).find((l) => l.id === id);
const withUsage = (model, input, output) => () => json(200, { model, choices: [{ message: { content: '{"title":"ok"}' } }], usage: { prompt_tokens: input, completion_tokens: output } });
const cfDayLimit = () => json(429, { result: null, success: false, errors: [{ code: 3036, message: "You have used up your daily free allowance of 10,000 neurons." }], messages: [] });

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

// ── A. Idea prompts never list a viewer comment ─────────────────────────────

const addComment = (db, id, category, text) => db.run("INSERT INTO comments (id, platform, remote_comment_id, author, text, fetched_at, category, source) VALUES (?, 'youtube', ?, 'viewer', ?, ?, ?, 'api')", id, `rc-${id}`, text, nowIso(), category);
const addTopic = (db, id, title, origin) => db.run("INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, label, origin, demand_json, created_at, updated_at) VALUES (?, ?, 'tutorial', 'ai-in-30', 'x', 'y', 'evergreen', 'candidate', 'x', ?, '{}', ?, ?)", id, title, origin, nowIso(), nowIso());

test('idea drafts do not list a topic made from a viewer comment as an existing title: with only a praise comment the prompt is public', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  addComment(db, 'cmt_p', 'praise', 'Bahut accha video, mera naam Rahul Sharma hai, call karo 9999911111');
  topicFromComment(db, settings, 'cmt_p');
  addTopic(db, 'top_r', 'Gemini ka naya model aaya', 'research');
  const inputs = ideaDraftInputs(db);
  assert.ok(!inputs.existingTitles.some((t) => /Rahul|9999911111/.test(t)), 'no comment text in the titles');
  assert.ok(inputs.existingTitles.includes('Gemini ka naya model aaya'), 'ordinary topic titles are still listed');
  const { system, user } = ideaPrompts({ settings, ...inputs });
  assert.ok(!/Rahul|9999911111/.test(user));
  assert.equal(resolvePrivacyClass({ task: 'ideas', privacyClass: 'public', system, user }), 'public');
});

test('with a question comment in the prompt the idea call is private, as before', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  addComment(db, 'cmt_q', 'question', 'Kya AI meri naukri le lega?');
  topicFromComment(db, settings, 'cmt_q');
  const inputs = ideaDraftInputs(db);
  assert.ok(!inputs.existingTitles.some((t) => /naukri/.test(t)));
  const { system, user } = ideaPrompts({ settings, ...inputs });
  assert.equal(resolvePrivacyClass({ task: 'ideas', privacyClass: 'public', system, user }), 'private');
});

// ── B. A transient failure beats a midnight wait (no main AI) ───────────────

test('no main AI: Gemini busy and Groq out of its daily budget -> a retryable error, not a wait until 00:00 UTC', async (t) => {
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 0, neurons: 0, spentUntil: null } });
  t.mock.method(globalThis, 'fetch', routedFetch([['generativelanguage.googleapis.com', busy]]));
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['gemini', 'groq'] }), fakeSecrets(['gemini_api_key', 'groq_api_key']), DAY), (err) => {
    assert.notEqual(err.code, 'ai_quota');
    assert.equal(err.details?.retryAfter ?? null, null, 'no reset time to wait for');
    assert.equal(err.retryable, true);
    return true;
  });
});

test('a per-task pick whose leg is busy and whose fallback is out of budget also surfaces the busy error', async (t) => {
  const db = freshDb();
  seed(db, { cloudflare: { calls: 100, tokens: 0, neurons: 0, spentUntil: null } });
  const base = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'groq' }, fallbackChain: ['groq', 'cloudflare'] } });
  t.mock.method(globalThis, 'fetch', routedFetch([['api.groq.com', busy]]));
  await assert.rejects(call(db, base, fakeSecrets(BOTH), DAY), (err) => err.code !== 'ai_quota' && (err.details?.retryAfter ?? null) === null);
});

test('every tried leg spent -> still ai_quota with the reset time (no main AI)', async (t) => {
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 0, neurons: 0, spentUntil: null }, cloudflare: { calls: 100, tokens: 0, neurons: 0, spentUntil: null } });
  t.mock.method(globalThis, 'fetch', routedFetch([]));
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['groq', 'cloudflare'] }), fakeSecrets(BOTH), DAY), (err) => err.code === 'ai_quota' && err.details.retryAfter === MIDNIGHT);
});

// ── C. Neurons cap for Cloudflare ───────────────────────────────────────────

test('Cloudflare Neurons rates are the pricing page\'s, per million tokens, input and output apart; the cap is 8,000 a UTC day', () => {
  const cf = providerById('cloudflare');
  assert.deepEqual({ ...cf.neuronsPerMillionTokens['@cf/openai/gpt-oss-120b'] }, { input: 31818, output: 68182 });
  assert.deepEqual({ ...cf.neuronsPerMillionTokens['@cf/openai/gpt-oss-20b'] }, { input: 18182, output: 27273 });
  assert.deepEqual({ ...cf.neuronsPerMillionTokens['@cf/meta/llama-3.3-70b-instruct-fp8-fast'] }, { input: 26668, output: 204805 });
  for (const m of cf.allowedModels) assert.ok(cf.neuronsPerMillionTokens[m], `a rate for ${m}`);
  assert.equal(LEG_DAILY_CAPS.cloudflare.neurons, 8000);
  assert.equal(LEG_DAILY_CAPS.cloudflare.calls, 100, 'the call cap stays');
  assert.ok(Math.abs(neuronsFor(cf, '@cf/openai/gpt-oss-120b', { inputTokens: 2000, outputTokens: 4500 }) - 370.455) < 0.01);
  assert.ok(Math.abs(neuronsFor(cf, '@cf/meta/llama-3.3-70b-instruct-fp8-fast', { inputTokens: 1000, outputTokens: 1000 }) - 231.473) < 0.01);
  assert.equal(neuronsFor(providerById('groq'), 'openai/gpt-oss-120b', { inputTokens: 5, outputTokens: 5 }), 0, 'only Cloudflare is counted in Neurons');
});

test('Cloudflare stops before a call could pass 8,000 Neurons a UTC day, counted from the usage the provider reports', async (t) => {
  const db = freshDb();
  seed(db, { cloudflare: { calls: 3, tokens: 0, neurons: 7_300, spentUntil: null } });
  const fetch = routedFetch([['api.cloudflare.com', withUsage('@cf/openai/gpt-oss-120b', 2000, 4500)]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const settings = orderOnly(db, { fallbackChain: ['cloudflare'] });
  const secrets = fakeSecrets(CF);
  await call(db, settings, secrets, DAY);
  const used = sumOf(db, 'cloudflare');
  assert.ok(used.neurons > 7_600 && used.neurons < 7_750, String(used.neurons)); // 7,300 + the real 370, not the reserved worst case
  assert.equal(used.neuronCap, 8000);
  assert.equal(used.limitReached, true);
  await assert.rejects(call(db, settings, secrets, DAY), (err) => err.code === 'ai_quota' && /8,000 Neurons/.test(err.message) && err.details.retryAfter === MIDNIGHT);
  assert.equal(fetch.requests.length, 1);
});

test('a reply with no usage numbers is charged as if it had used the whole output limit (fail closed)', async (t) => {
  const db = freshDb();
  t.mock.method(globalThis, 'fetch', routedFetch([['api.cloudflare.com', () => json(200, { model: '@cf/openai/gpt-oss-120b', choices: [{ message: { content: '{"title":"ok"}' } }] })]]));
  await call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(CF), DAY);
  assert.ok(sumOf(db, 'cloudflare').neurons >= 558, String(sumOf(db, 'cloudflare').neurons));
});

test('no copy promises that nothing can be charged: a paid account can still be billed, so use a Free-plan account without a card', async (t) => {
  const enough = (text, where) => {
    assert.match(text, /paid account/i, where);
    assert.match(text, /without a card/i, where);
    assert.doesNotMatch(text, /nothing (can be charged|is billed|is charged)/i, where);
  };
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 0, neurons: 0, spentUntil: null } });
  t.mock.method(globalThis, 'fetch', routedFetch([['api.cloudflare.com', cfDayLimit]]));
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(BOTH), DAY), (err) => { enough(err.hint, 'budget hint'); return true; });
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(CF), DAY), (err) => { enough(err.hint, 'Cloudflare quota hint'); return true; });
  enough(SECRET_DEFS.cloudflare_api_token.hint, 'secrets hint');
  enough(AI_LEGS.find((l) => l.id === 'cloudflare').note, 'Setup note');
  enough(readFileSync(new URL('../docs/CREDENTIALS.md', import.meta.url), 'utf8'), 'docs');
});

// ── D. Budget housekeeping ──────────────────────────────────────────────────

test('saving a new key, token or account ID for a leg also clears that leg\'s budget (counts and spent day), no other leg', (t) => {
  t.mock.method(Date, 'now', () => DAY); // forgetLegFailures reads the real clock; the seeded budget is the 4 Nov day
  const db = freshDb();
  const spent = { calls: 800, tokens: 160_000, neurons: 8_100, spentUntil: MIDNIGHT };
  for (const [slot, leg, other] of [['groq_api_key', 'groq', 'cloudflare'], ['cloudflare_api_token', 'cloudflare', 'groq'], ['cloudflare_account_id', 'cloudflare', 'groq']]) {
    seed(db, { groq: spent, cloudflare: spent });
    forgetLegFailures(slot, db);
    assert.deepEqual([sumOf(db, leg).calls, sumOf(db, leg).tokens, sumOf(db, leg).neurons, sumOf(db, leg).spentUntil, sumOf(db, leg).limitReached], [0, 0, 0, null, false], slot);
    assert.equal(sumOf(db, other).limitReached, true, `${slot} leaves ${other} alone`);
  }
  forgetLegFailures('gemini_api_key', db);
  assert.ok(sumOf(db, 'groq').limitReached || sumOf(db, 'cloudflare').limitReached, 'an unrelated key changes nothing');
  assert.match(readFileSync(new URL('../src/web/api-core.js', import.meta.url), 'utf8'), /forgetLegFailures\(name, db, \{ changed \}\)/);
});

test('a stored "spent until" far in the future is cut to the next UTC reset; an expired, negative or odd one cannot unlock or lock a leg wrongly', () => {
  const db = freshDb();
  seed(db, { groq: { calls: 0, tokens: 0, neurons: 0, spentUntil: '2099-01-01T00:00:00.000Z' } });
  assert.equal(sumOf(db, 'groq').spentUntil, MIDNIGHT);
  assert.equal(sumOf(db, 'groq', NEXT_DAY).limitReached, false, 'free again after the reset');
  for (const old of ['1969-12-31T00:00:00.000Z', -5, null]) {
    seed(db, { groq: { calls: 0, tokens: 0, neurons: 0, spentUntil: old } });
    assert.equal(sumOf(db, 'groq').limitReached, false, String(old));
  }
  seed(db, { groq: { calls: 0, tokens: 0, neurons: 0, spentUntil: 'soon' } });
  assert.equal(sumOf(db, 'groq').spentUntil, MIDNIGHT, 'garbage fails closed until the reset');
});

test('an unreadable budget row fails CLOSED for the rest of the UTC day (nothing is sent), then the new day starts clean', async (t) => {
  for (const raw of ['{not json', '[]', '"x"', '{"day":5}', 'null']) {
    const db = freshDb();
    seedRaw(db, raw);
    const fetch = routedFetch([['api.groq.com', ok('openai/gpt-oss-120b')]]);
    t.mock.method(globalThis, 'fetch', fetch);
    const settings = orderOnly(db, { fallbackChain: ['groq'] });
    const secrets = fakeSecrets(['groq_api_key']);
    await assert.rejects(call(db, settings, secrets, DAY), (err) => err.code === 'ai_quota' && /daily limit reached/i.test(err.message), raw);
    await assert.rejects(call(db, settings, secrets, DAY + 3 * 3_600_000), (err) => err.code === 'ai_quota', `${raw} still closed hours later`);
    assert.equal(fetch.requests.length, 0, raw);
    assert.equal((await call(db, settings, secrets, NEXT_DAY)).provider, 'groq', `${raw}: next UTC day is clean`);
    t.mock.restoreAll();
  }
});

// ── E. One synchronous step: check and reserve ──────────────────────────────

test('parallel calls cannot pass the cap together: 10 at once with 5 left send exactly 5 requests', async (t) => {
  const db = freshDb();
  seed(db, { groq: { calls: 795, tokens: 0, neurons: 0, spentUntil: null } });
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent += 1; await new Promise((r) => setTimeout(r, 5)); return ok('openai/gpt-oss-120b')(); });
  const settings = orderOnly(db, { fallbackChain: ['groq'] });
  const secrets = fakeSecrets(['groq_api_key']);
  const results = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => call(db, settings, secrets, DAY, { user: `q${i}` })));
  assert.equal(sent, 5);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'ai_quota'));
  assert.equal(sumOf(db, 'groq').calls, 800);
});

test('a call that never reached the network (a bad account ID) gives its reserved call back', async (t) => {
  const db = freshDb();
  seed(db, { cloudflare: { calls: 10, tokens: 0, neurons: 0, spentUntil: null } });
  t.mock.method(globalThis, 'fetch', routedFetch([]));
  const secrets = fakeSecrets(CF);
  const get = secrets.get;
  secrets.get = async (name) => (name === 'cloudflare_account_id' ? 'not-a-real-id' : get(name));
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), secrets, DAY), (err) => err.code === 'leg_setup_invalid');
  assert.equal(sumOf(db, 'cloudflare').calls, 10);
  assert.equal(sumOf(db, 'cloudflare').neurons, 0, 'and its reserved Neurons');
});

// ── F. Compare and picks respect the budget ─────────────────────────────────

test('a leg the app has stopped is not offered in a compare (also after a restart) and is not counted as a failure', async (t) => {
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 0, neurons: 0, spentUntil: null } }, new Date().toISOString().slice(0, 10));
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const secrets = fakeSecrets(['gemini_api_key', 'openrouter_api_key', 'groq_api_key']);
  clearProviderHealth(); // as after a restart: only the database remembers
  const list = compareCandidates({ settings, secrets, task: 'script', privacyClass: 'public', db });
  const groq = list.find((c) => c.id === 'groq');
  assert.equal(groq.eligible, false);
  assert.equal(groq.whyCode, 'quota');
  const fetch = routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')], ['openrouter.ai', ok('nvidia/nemotron-3-ultra-550b-a55b:free')], ['api.groq.com', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const out = await runCompareCalls({ db, secrets, settings, task: 'script', privacyClass: 'public', system: 'sys', user: 'usr', schema, schemaName: 'fixes2.cmp.v1', order: (l) => l });
  assert.deepEqual(out.entries.map((e) => [e.provider, e.outcome]), [['gemini', 'ok'], ['openrouter', 'ok']]);
  assert.deepEqual(out.skipped.map((s) => s.name), ['Groq']);
  assert.equal(fetch.requests.some((r) => r.host === 'api.groq.com'), false);
});

test('a per-task pick that the app has stopped for the day is "skipped" in the scoreboard, not a failure of that AI', async (t) => {
  const db = freshDb();
  seed(db, { groq: { calls: 800, tokens: 0, neurons: 0, spentUntil: null } });
  const base = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'groq' } } });
  t.mock.method(globalThis, 'fetch', routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]));
  const res = await call(db, base, fakeSecrets(['gemini_api_key', 'groq_api_key']), DAY);
  assert.equal(res.provider, 'gemini');
  assert.match(res.note, /Groq daily limit reached/);
  const row = db.get("SELECT outcome, reason FROM ai_task_calls WHERE picked = 'groq'");
  assert.equal(row.outcome, 'skipped');
  assert.equal(row.reason, 'daily limit');
});

// ── G. Redaction, redirects, setup errors ───────────────────────────────────

test('the stored Cloudflare account ID is redacted on the Cloudflare path only; other providers\' 32-hex ids are left as they are', async (t) => {
  const db = freshDb();
  const other = 'f0e1d2c3b4a5968778695a4b3c2d1e0f';
  t.mock.method(globalThis, 'fetch', routedFetch([['api.cloudflare.com', () => json(404, { errors: [{ code: 7003, message: `No route for /client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions (request ${other})` }] })]]));
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['cloudflare'] }), fakeSecrets(CF), DAY), (err) => {
    assert.ok(!err.message.includes(ACCOUNT), 'the account ID is gone');
    assert.match(err.message, /\[id\]/);
    assert.ok(err.message.includes(other), 'only the stored value is redacted');
    return true;
  });
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', routedFetch([['openrouter.ai', () => json(500, { error: { message: `upstream failed, request ${other}` } })]]));
  await assert.rejects(openaiCompatibleStructured({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: KEYS.openrouter_api_key, model: 'm', system: 's', user: 'u', schema }), (err) => err.message.includes(other));
});

test('only the Groq and Cloudflare legs refuse redirects; Gemini, OpenRouter and a main AI keep the default', async (t) => {
  const seen = {};
  t.mock.method(globalThis, 'fetch', async (url, opts) => { seen[new URL(url).hostname] = opts.redirect ?? 'default'; return ok()(); });
  const db = freshDb();
  for (const leg of ['groq', 'cloudflare', 'gemini', 'openrouter']) {
    await call(db, orderOnly(db, { fallbackChain: [leg] }), fakeSecrets(['groq_api_key', ...CF, 'gemini_api_key', 'openrouter_api_key']), DAY, { user: leg });
  }
  assert.deepEqual(seen, { 'api.groq.com': 'error', 'api.cloudflare.com': 'error', 'generativelanguage.googleapis.com': 'default', 'openrouter.ai': 'default' });
  await openaiCompatibleStructured({ baseUrl: 'https://api.openai.com/v1', apiKey: KEYS.openai_api_key, model: 'm', system: 's', user: 'u', schema });
  assert.equal(seen['api.openai.com'], 'default');
});

test('a redirect from a leg is stopped with a clear, non-retryable message, and no other model is tried', async (t) => {
  const db = freshDb();
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => { sent += 1; throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') }); });
  await assert.rejects(call(db, orderOnly(db, { fallbackChain: ['groq'] }), fakeSecrets(['groq_api_key']), DAY), (err) => {
    assert.match(err.message, /redirect/i);
    assert.match(err.message, /api\.groq\.com/);
    assert.equal(err.retryable, false);
    assert.ok(!err.message.includes(KEYS.groq_api_key));
    return true;
  });
  assert.equal(sent, 1);
});

test('a bad account ID has its own plain words in a pick note and a failed-pick reason', async (t) => {
  assert.deepEqual(errorKind(new AppError('leg_setup_invalid', 'x', { status: 412 })), { kind: 'bad_setup' });
  const db = freshDb();
  const base = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'cloudflare' } } });
  t.mock.method(globalThis, 'fetch', routedFetch([['generativelanguage.googleapis.com', ok('gemini-3.8-flash')]]));
  const secrets = fakeSecrets(['gemini_api_key', ...CF]);
  const get = secrets.get;
  secrets.get = async (name) => (name === 'cloudflare_account_id' ? 'nope' : get(name));
  const res = await call(db, base, secrets, DAY);
  assert.equal(res.provider, 'gemini');
  assert.match(res.note, /Cloudflare account ID is not valid/);
  assert.equal(db.get("SELECT outcome FROM ai_task_calls WHERE picked = 'cloudflare'").outcome, 'skipped');
});
