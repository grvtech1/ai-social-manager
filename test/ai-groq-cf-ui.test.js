// Setup → AI for the Groq and Cloudflare legs (public/js/views/ai-provider-fields.js + ai-leg-status.js) and the AI compare list.
// Only the data and the HTML they draw are checked: no browser, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_LEGS, AI_PROVIDER_FIELDS } from '../public/js/views/ai-provider-fields.js';
import { defaultSettings } from '../src/core/settings.js';
import { PROVIDERS, TASK_PICKS, providerById } from '../src/ai/provider-registry.js';
import { SECRET_DEFS } from '../src/core/secrets.js';
import { freshDb, settingsFor } from './helpers.js';
import { compareCandidates, comparePlan, COMPARE_PROVIDERS } from '../src/ai/compare.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { fakeSecrets } from './ai-leg-helpers.js';

// UI helpers only read the CSRF meta tag at import.
const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const { legRowsHtml, freeKeyWarning, mainAiGroqNote } = await import('../public/js/views/ai-leg-status.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;

const byPath = Object.fromEntries(AI_PROVIDER_FIELDS.map((f) => [f[0], f]));
const get = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const draw = (settings, saved = []) => String(legRowsHtml({ settings, has: (name) => saved.includes(name) }));

test('the legs the page knows match the registry: ids, key slots and privacy', () => {
  assert.deepEqual(AI_LEGS.map((l) => l.id), ['gemini', 'openrouter', 'groq', 'cloudflare']);
  for (const leg of AI_LEGS) {
    const p = providerById(leg.id);
    assert.deepEqual([...leg.secrets], [p.secretName, ...(p.accountIdSecret ? [p.accountIdSecret] : [])], leg.id);
    for (const s of leg.secrets) assert.ok(SECRET_DEFS[s], s);
    assert.equal(leg.publicOnly, p.privacy === 'public_only', `${leg.id} privacy`);
    assert.equal(leg.modelPath, `ai.fallbackModels.${p.modelKey}`);
  }
});

test('Setup → AI has a model field for each new leg, a longer order hint, and the free-plan hint in simple English', () => {
  assert.ok(byPath['ai.fallbackModels.groq'], 'Groq model field');
  assert.ok(byPath['ai.fallbackModels.cloudflare'], 'Cloudflare model field');
  assert.match(byPath['ai.fallbackModels.groq'][3], /Free plan/);
  assert.match(byPath['ai.fallbackModels.groq'][3], /no card/i);
  assert.match(byPath['ai.fallbackModels.groq'][3], /public work only/i);
  assert.match(byPath['ai.fallbackModels.cloudflare'][3], /public work only/i);
  assert.match(byPath['ai.fallbackChain'][1], /groq, cloudflare/);
  const defaults = defaultSettings();
  for (const path of ['ai.fallbackModels.groq', 'ai.fallbackModels.cloudflare']) assert.notEqual(get(defaults, path), undefined, path);
  assert.equal(byPath['ai.fallbackModels.groq'][2], 'text');
});

test('the per-task choices: public tasks may pick the new legs, scene rewrite and comments may not', () => {
  for (const task of ['ideas', 'extract', 'script', 'imagepost']) {
    assert.deepEqual(byPath[`ai.taskProviders.${task}`][4].map((o) => o.value), [...TASK_PICKS.public], task);
  }
  for (const task of ['scene', 'comments']) {
    assert.deepEqual(byPath[`ai.taskProviders.${task}`][4].map((o) => o.value), [...TASK_PICKS.private], task);
  }
  const labels = byPath['ai.taskProviders.script'][4].map((o) => o.label).join(' | ');
  assert.match(labels, /Groq/);
  assert.match(labels, /Cloudflare/);
  assert.match(labels, /public/i);
});

test('the leg rows: a label, the key status, the model and the place in the order for every leg', () => {
  const settings = defaultSettings();
  const out = draw(settings, ['gemini_api_key', 'groq_api_key']);
  for (const name of ['Gemini', 'OpenRouter', 'Groq', 'Cloudflare']) assert.match(out, new RegExp(name));
  assert.match(out, /data-leg="groq"/);
  assert.match(out, /data-leg="cloudflare"/);
  assert.match(out, /openai\/gpt-oss-120b/);
  assert.match(out, /@cf\/openai\/gpt-oss-120b/);
  assert.match(out, /Order: 1/, 'Gemini is first');
  assert.match(out, /Not in the order/, 'the new legs are off by default');
  const groqRow = out.split('data-leg="groq"')[1].split('data-leg="cloudflare"')[0];
  assert.match(groqRow, /key saved/i);
  const cfRow = out.split('data-leg="cloudflare"')[1];
  assert.match(cfRow, /no key/i);
});

test('the privacy note "Public work only" shows on both new rows and not on Gemini or OpenRouter', () => {
  const out = draw(defaultSettings());
  const rows = out.split('<li').slice(1);
  assert.equal(rows.length, 4);
  for (const row of rows) {
    const publicOnly = /data-leg="(groq|cloudflare)"/.test(row);
    assert.equal(/Public work only/.test(row), publicOnly, row.slice(0, 80));
  }
});

test('Cloudflare with only the token says the account ID is missing; with both it is saved', () => {
  const settings = defaultSettings();
  const half = draw(settings, ['cloudflare_api_token']).split('data-leg="cloudflare"')[1];
  assert.match(half, /account ID missing/i);
  assert.doesNotMatch(half, /key saved/i);
  const full = draw(settings, ['cloudflare_api_token', 'cloudflare_account_id']).split('data-leg="cloudflare"')[1];
  assert.match(full, /key saved/i);
});

test('a leg he put in the order shows its place; the model comes from his settings and is escaped', () => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { fallbackChain: ['gemini', 'openrouter', 'cloudflare', 'groq'], fallbackModels: { groq: 'qwen/qwen3.8-27b' } } });
  const out = draw(settings);
  assert.match(out.split('data-leg="cloudflare"')[1].split('data-leg="groq"')[0], /Order: 3/);
  assert.match(out.split('data-leg="groq"')[1], /Order: 4/);
  assert.match(out, /qwen\/qwen3\.8-27b/);
  const hostile = { ...settings, ai: { ...settings.ai, fallbackModels: { ...settings.ai.fallbackModels, groq: '<img src=x onerror=alert(1)>' } } };
  assert.doesNotMatch(draw(hostile), /<img src=x/);
});

test('the AI tab draws the rows from the Secrets list it already loads, and the page text has no Hinglish', () => {
  const src = readFileSync(new URL('../public/js/views/setup.js', import.meta.url), 'utf8');
  assert.match(src, /legRowsHtml\(\{ settings: fresh, has, budgets: legBudgets \}\)/);
  const rows = readFileSync(new URL('../public/js/views/ai-leg-status.js', import.meta.url), 'utf8');
  assert.doesNotMatch(rows, /style="/, 'CSP: no inline style');
  assert.ok(PROVIDERS.some((p) => p.id === 'groq'));
});

test('the card tells the truth: a leg also runs when picked for a public task or included in AI compare, once its key is saved', () => {
  const out = draw(defaultSettings());
  assert.match(out, /pick them for a public task/);
  assert.match(out, /AI compare/);
  assert.doesNotMatch(out, /only after you add/);
  assert.doesNotMatch(out, /never calls a leg/i);
  for (const leg of AI_LEGS) assert.doesNotMatch(leg.note, /off until/i, leg.id);
});

test('the leg status shows "Daily limit reached" in simple English when the app has stopped a leg, and the use so far otherwise', () => {
  const budgets = [
    { id: 'groq', calls: 800, callCap: 800, tokens: 5, tokenCap: 160_000, spentUntil: null, limitReached: true, resetAt: '2026-11-05T00:00:00.000Z' },
    { id: 'cloudflare', calls: 7, callCap: 100, tokens: 0, tokenCap: null, spentUntil: null, limitReached: false, resetAt: '2026-11-05T00:00:00.000Z' },
  ];
  const out = String(legRowsHtml({ settings: defaultSettings(), has: () => true, budgets }));
  const groq = out.split('data-leg="groq"')[1].split('data-leg="cloudflare"')[0];
  assert.match(groq, /Daily limit reached/);
  assert.match(groq, /resets 00:00 UTC/);
  const cf = out.split('data-leg="cloudflare"')[1];
  assert.match(cf, /Today: 7 of 100 calls/);
  assert.doesNotMatch(cf, /Daily limit reached/);
  assert.doesNotMatch(draw(defaultSettings()), /Today:|Daily limit/, 'no numbers without the budget data');
});

test('the key warning: nothing stored, or only public-work keys stored, is said in plain words; any private-work key silences it', () => {
  const only = (...names) => (n) => names.includes(n);
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: only() }), 'none');
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: only('cloudflare_api_token') }), 'none', 'a token without the account ID is not a key yet');
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: only('groq_api_key') }), 'public_only');
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: only('cloudflare_api_token', 'cloudflare_account_id') }), 'public_only');
  for (const key of ['gemini_api_key', 'openrouter_api_key']) assert.equal(freeKeyWarning({ freeFallbacks: true, has: only(key, 'groq_api_key') }), null, key);
  assert.equal(freeKeyWarning({ freeFallbacks: true, has: only('github_models_token', 'groq_api_key') }), 'public_only', 'GitHub closed GitHub Models: its old token is no key');
  assert.equal(freeKeyWarning({ freeFallbacks: false, has: only() }), null);
});

test('a main AI set to api.groq.com gets a note: it can get private work; the Groq leg itself is public work only', () => {
  const settings = (baseUrl, provider = 'openai_compatible') => ({ ai: { provider, openaiCompatible: { baseUrl } } });
  const note = mainAiGroqNote(settings('https://api.groq.com/openai/v1'));
  assert.match(note, /Groq as main AI can get private work/);
  assert.match(note, /public work only/);
  for (const other of [settings('https://api.openai.com/v1'), settings('https://api.groq.com.evil.example/v1'), settings('not a url'), settings('https://api.groq.com/openai/v1', 'gemini'), { ai: { provider: 'template' } }]) {
    assert.equal(mainAiGroqNote(other), null, JSON.stringify(other));
  }
});

test('Setup → AI draws the budget, the key warning and the Groq note; the stale "both Gemini and OpenRouter" texts are gone', () => {
  const setup = readFileSync(new URL('../public/js/views/setup.js', import.meta.url), 'utf8');
  assert.match(setup, /freeKeyWarning\(/);
  assert.match(setup, /mainAiGroqNote\(/);
  assert.match(setup, /\/api\/ai\/health/);
  assert.doesNotMatch(setup, /!has\('gemini_api_key'\) && !has\('openrouter_api_key'\) && !has\('github_models_token'\)/, 'the old warning ignored Groq and Cloudflare');
  const view = (f) => readFileSync(new URL(`../public/js/views/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(view('research-extra.js'), /both Gemini and OpenRouter/);
  assert.match(view('community.js'), /Groq and Cloudflare are never used here/, 'comments are private work: only Gemini and OpenRouter');
  assert.doesNotMatch(readFileSync(new URL('../src/jobs/compare-job.js', import.meta.url), 'utf8'), /add free keys for Gemini and OpenRouter;/);
  const docs = readFileSync(new URL('../docs/CREDENTIALS.md', import.meta.url), 'utf8');
  assert.doesNotMatch(docs, /never calls a leg that is not in the order/);
  assert.match(docs, /pick them for a public task/i);
});

// ── AI compare (muqabla) ────────────────────────────────────────────────────

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('compare: without the new keys nothing changes - still Gemini and OpenRouter, no row for Groq or Cloudflare', () => {
  assert.deepEqual([...COMPARE_PROVIDERS], ['gemini', 'openrouter']);
  const settings = settingsFor(freshDb());
  const list = compareCandidates({ settings, secrets: fakeSecrets(['gemini_api_key', 'openrouter_api_key']), task: 'script', privacyClass: 'public' });
  assert.deepEqual(list.map((c) => c.id), ['gemini', 'openrouter']);
});

test('compare: Groq joins a public compare when its key exists, Cloudflare when both of its slots do', () => {
  const settings = settingsFor(freshDb());
  const names = ['gemini_api_key', 'openrouter_api_key', 'groq_api_key', 'cloudflare_api_token', 'cloudflare_account_id'];
  const list = compareCandidates({ settings, secrets: fakeSecrets(names), task: 'script', privacyClass: 'public' });
  assert.deepEqual(list.map((c) => c.id), ['gemini', 'openrouter', 'groq', 'cloudflare']);
  assert.deepEqual(list.filter((c) => c.eligible).map((c) => c.id), ['gemini', 'openrouter', 'groq'], 'at most three take part; the fourth is left out in the open');
  assert.equal(list.find((c) => c.id === 'groq').model, 'openai/gpt-oss-120b');
  assert.equal(list.find((c) => c.id === 'cloudflare').model, '@cf/openai/gpt-oss-120b');
  const plan = comparePlan({ settings, secrets: fakeSecrets(names), task: 'script', privacyClass: 'public' });
  assert.equal(plan.usd, 0);
  assert.equal(plan.calls, 3, 'a compare shows at most three results (A, B, C)');
});

test('compare: a Cloudflare token without the account ID is listed as not included, with the reason', () => {
  const settings = settingsFor(freshDb());
  const list = compareCandidates({ settings, secrets: fakeSecrets(['gemini_api_key', 'cloudflare_api_token']), task: 'script', privacyClass: 'public' });
  const cf = list.find((c) => c.id === 'cloudflare');
  assert.equal(cf.eligible, false);
  assert.equal(cf.whyCode, 'no_account_id');
  assert.match(cf.why, /account ID/);
});

test('compare: private work and private tasks never include the new legs', () => {
  const settings = settingsFor(freshDb());
  const names = ['gemini_api_key', 'openrouter_api_key', 'groq_api_key', 'cloudflare_api_token', 'cloudflare_account_id'];
  for (const [task, privacyClass] of [['script', 'private'], ['comments', 'public'], ['scene', 'private']]) {
    const list = compareCandidates({ settings, secrets: fakeSecrets(names), task, privacyClass });
    for (const id of ['groq', 'cloudflare']) {
      const c = list.find((x) => x.id === id);
      assert.equal(c.eligible, false, `${task} ${id}`);
      assert.ok(['private', 'not_for_task'].includes(c.whyCode), `${task} ${id} ${c.whyCode}`);
    }
  }
});

test('compare: a Groq model off the free list is "paid model: not in compare"', () => {
  const base = settingsFor(freshDb());
  const settings = { ...base, ai: { ...base.ai, fallbackModels: { ...base.ai.fallbackModels, groq: 'llama-3.3-70b-versatile' } } };
  const c = compareCandidates({ settings, secrets: fakeSecrets(['groq_api_key']), task: 'script', privacyClass: 'public' }).find((x) => x.id === 'groq');
  assert.equal(c.eligible, false);
  assert.equal(c.whyCode, 'paid');
});
