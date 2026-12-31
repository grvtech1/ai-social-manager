// GitHub closed GitHub Models. What this proves: it is never asked, as a free AI or as the main AI; a saved free order that holds only it
// stays that (no other AI is put in its place) and the screens say so; a mixed order works on in its order; "no saved order", "only the closed
// AI" and "mixed" stay three different things; an old token can be removed and a new one is refused by the server. No network, no DPAPI.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { freshDb, settingsFor } from './helpers.js';
import { structuredCall, aiConfigured } from '../src/ai/llm.js';
import { listModels, clearModelCache } from '../src/ai/models.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import * as registry from '../src/ai/provider-registry.js';
import { getSettings, updateSettings } from '../src/core/settings.js';
import { createSecretStore, SECRET_DEFS } from '../src/core/secrets.js';
import { registerCore } from '../src/web/api-core.js';
import { writeImagePostSpec } from '../src/imageposts/generate.js';
import { paths } from '../src/config.js';
import { nowIso } from '../src/core/util.js';
import { ok, busy, noCredit, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const { isAppLeg, providerById, readFallbackChain } = registry;
globalThis.document ??= { querySelector: () => null }; // the screens' shared request code reads the page's token when it loads
const schema = z.object({ title: z.string() });
const GITHUB_HOSTS = ['models.github.ai', 'models.inference.ai.azure.com'];
const ALL_KEYS = ['openai_api_key', 'gemini_api_key', 'openrouter_api_key', 'github_models_token'];
const quiet = { info() {}, warn() {}, error() {}, child() { return quiet; } };
const MAIN = { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9973/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false };

/** The settings as an older app version stored them: written past today's check. */
function stored(db, ai) {
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
    JSON.stringify({ ai: { cacheResponses: false, ...ai } }), nowIso());
  return getSettings(db);
}
const call = (db, settings, over = {}, names = ALL_KEYS) => structuredCall({ db, secrets: fakeSecrets(names), settings, task: 'variant', system: 'sys', user: 'usr', schema, schemaName: 'closed.test.v1', ...over });
const hosts = (fetch) => fetch.requests.map((r) => r.host);
const everyone = () => routedFetch([['generativelanguage.googleapis.com', ok()], ['openrouter.ai', ok()], ['models.github.ai', ok()], ['models.inference.ai.azure.com', ok()], ['127.0.0.1:9973', ok()]]);

test.beforeEach(() => { resetAllCircuits(); clearModelCache(); });

// ---------- the saved order ----------

test('the registry: GitHub Models is closed, so the app never calls it, and its name stays for the history', () => {
  assert.equal(isAppLeg('github_models'), false);
  assert.equal(providerById('github_models')?.name, 'GitHub Models');
});

test('a saved order with only GitHub stays that: it loads, survives another save and a reload, and is not the default order', () => {
  for (const chain of [['github_models'], ['github_models', 'agentrouter'], ['agentrouter', 'github_models'], ['github_models', 'github_models'], ['github_models', 'no_such_ai']]) {
    const db = freshDb();
    assert.deepEqual(stored(db, { fallbackChain: chain }).ai.fallbackChain, ['github_models'], JSON.stringify(chain));
    updateSettings(db, { ai: { callDeadlineMs: 120_000 } });
    assert.deepEqual(getSettings(db).ai.fallbackChain, ['github_models'], `after a save: ${JSON.stringify(chain)}`);
    // The older Settings page sends the whole order back with every save.
    updateSettings(db, { ai: { fallbackChain: getSettings(db).ai.fallbackChain } });
    assert.deepEqual(getSettings(db).ai.fallbackChain, ['github_models']);
  }
});

test('a mixed order works on in its order; no saved order and an AgentRouter-only order stay as they were', () => {
  const db = freshDb();
  assert.deepEqual(stored(db, { fallbackChain: ['openrouter', 'github_models', 'gemini'] }).ai.fallbackChain, ['openrouter', 'gemini']);
  updateSettings(db, { ai: { callDeadlineMs: 120_000 } });
  assert.deepEqual(getSettings(db).ai.fallbackChain, ['openrouter', 'gemini']);
  assert.deepEqual(stored(freshDb(), {}).ai.fallbackChain, ['gemini', 'openrouter'], 'no saved order');
  assert.deepEqual(stored(freshDb(), { fallbackChain: ['agentrouter'] }).ai.fallbackChain, ['gemini', 'openrouter'], 'AgentRouter only, as before');
  assert.deepEqual(readFallbackChain('not a list'), 'not a list', 'a damaged value is left for the settings check');
  assert.throws(() => updateSettings(freshDb(), { ai: { fallbackChain: ['gemini', 'github_models', 'gemini'] } }), 'a provider twice is still refused');
});

// ---------- the call path ----------

test('only GitHub in the order: nothing is sent to another AI, with every key saved, and the message says why', async (t) => {
  const db = freshDb();
  const settings = stored(db, { fallbackChain: ['github_models'] });
  const fetch = everyone();
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, settings), (err) => {
    assert.equal(err.code, 'missing_requirement');
    assert.match(err.message, /GitHub closed GitHub Models, the only AI in your free order/);
    assert.doesNotMatch(err.message, /terms forbid/);
    return true;
  });
  assert.deepEqual(hosts(fetch), []);
  assert.equal(aiConfigured(settings, fakeSecrets(ALL_KEYS)), false);
});

test('only GitHub in the order: the main AI that fails is not replaced by another one', async (t) => {
  const db = freshDb();
  stored(db, { fallbackChain: ['github_models'] });
  const settings = settingsFor(db, { ai: MAIN });
  const fetch = routedFetch([['127.0.0.1:9973', noCredit], ['generativelanguage.googleapis.com', ok()], ['openrouter.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, settings), (err) => err.code === 'ai_no_credit');
  assert.deepEqual([...new Set(hosts(fetch))], ['127.0.0.1']);
});

test('only GitHub in the order: the AI picked for a task is still asked, and nothing after it', async (t) => {
  const db = freshDb();
  const settings = stored(db, { fallbackChain: ['github_models'] });
  const fetch = routedFetch([['generativelanguage.googleapis.com', busy], ['openrouter.ai', ok()], ['models.github.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(call(db, settings, { task: 'ideas', privacyClass: 'public' }));
  assert.deepEqual([...new Set(hosts(fetch))], ['generativelanguage.googleapis.com']);
});

test('a mixed order is asked in its own order and never at GitHub', async (t) => {
  const db = freshDb();
  const settings = stored(db, { fallbackChain: ['github_models', 'openrouter', 'gemini'] });
  const fetch = routedFetch([['openrouter.ai', busy], ['generativelanguage.googleapis.com', ok()], ['models.github.ai', ok()]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const res = await call(db, settings);
  assert.equal(res.provider, 'gemini');
  assert.equal(hosts(fetch)[0], 'openrouter.ai');
  assert.equal(hosts(fetch).includes('models.github.ai'), false);
});

test('a saved token for GitHub and no other key: the message says it is closed, not that its terms forbid this', async () => {
  const db = freshDb();
  await assert.rejects(call(db, stored(db, {}), {}, ['github_models_token']), (err) => {
    assert.match(err.message, /GitHub closed GitHub Models/);
    assert.doesNotMatch(err.message, /terms forbid/);
    return true;
  });
});

// ---------- the main AI ----------

test('GitHub Models as the main AI (both of its addresses) is never asked, not even through a free AI in its place', async (t) => {
  assert.deepEqual([...(registry.CLOSED_AI_HOSTS ?? [])], GITHUB_HOSTS);
  for (const host of GITHUB_HOSTS) {
    const db = freshDb();
    const settings = stored(db, { ...MAIN, openaiCompatible: { ...MAIN.openaiCompatible, baseUrl: `https://${host}/inference` } });
    // A pause left from the days it still answered with errors: it must not send his work to a free AI instead.
    db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('ai_primary_pause', ?, ?)",
      JSON.stringify({ provider: 'openai_compatible', model: 'm', code: 'integration_error', reason: 'gone', until: new Date(Date.now() + 3600_000).toISOString() }), nowIso());
    const fetch = everyone();
    t.mock.method(globalThis, 'fetch', fetch);
    await assert.rejects(call(db, settings), (err) => /GitHub closed GitHub Models/.test(err.message));
    assert.deepEqual(hosts(fetch), [], host);
  }
});

test('the list of models is not asked at GitHub either', async () => {
  for (const host of GITHUB_HOSTS) {
    const db = freshDb();
    const settings = stored(db, { ...MAIN, openaiCompatible: { ...MAIN.openaiCompatible, baseUrl: `https://${host}/inference` } });
    const asked = [];
    const out = await listModels({ provider: 'openai', secrets: fakeSecrets(ALL_KEYS), settings, refresh: true, fetchImpl: async (u) => { asked.push(u); return new Response('{}'); } });
    assert.deepEqual(asked, [], host);
    assert.match(out.note, /GitHub closed GitHub Models/);
  }
});

// ---------- the routes ----------

function app(db) {
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  const secrets = createSecretStore({ dir: path.join(paths.data, `closed-secrets-${Math.random().toString(36).slice(2)}`), log: quiet, platform: 'linux' });
  registerCore(router, { db, secrets, getSettings: () => getSettings(db), worker: { status: () => ({}) }, log: quiet });
  const run = async (key, body, params = {}) => {
    let answer = null;
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { headers: {} });
    await routes[key](req, { writeHead() {}, setHeader() {}, end: (text) => { answer = JSON.parse(String(text)); } }, params);
    return answer;
  };
  return { run, secrets };
}

test('PUT /api/secrets refuses a new GitHub token; an old one can still be removed, and its value is never sent back', async () => {
  const db = freshDb();
  const { run, secrets } = app(db);
  await assert.rejects(run('put /api/secrets/:name', { value: 'ghp_new' }, { name: 'github_models_token' }), (err) => /GitHub closed GitHub Models/.test(err.message));
  assert.equal(secrets.has('github_models_token'), false);
  await secrets.set('github_models_token', 'ghp_saved_before');
  const listed = await run('get /api/secrets');
  assert.equal(listed.data.find((s) => s.name === 'github_models_token').removeOnly, true);
  assert.equal(listed.data.filter((s) => s.removeOnly).length, 1, 'only the closed AI');
  assert.equal(JSON.stringify(listed).includes('ghp_saved_before'), false);
  await run('del /api/secrets/:name', undefined, { name: 'github_models_token' });
  assert.equal(secrets.has('github_models_token'), false);
  assert.equal(SECRET_DEFS.gemini_api_key.removeOnly, undefined);
});

test('PUT /api/settings refuses GitHub as a new main AI address; one saved before stays, and other settings still save', async () => {
  const db = freshDb();
  const { run } = app(db);
  for (const host of GITHUB_HOSTS) {
    await assert.rejects(run('put /api/settings', { ai: { openaiCompatible: { baseUrl: `https://${host}/inference` } } }), (err) => /GitHub closed GitHub Models/.test(err.message));
  }
  stored(db, { ...MAIN, openaiCompatible: { ...MAIN.openaiCompatible, baseUrl: 'https://models.github.ai/inference' } });
  const out = await run('put /api/settings', { ai: { openaiCompatible: { baseUrl: 'https://models.github.ai/inference' }, callDeadlineMs: 120_000 } });
  assert.equal(out.data.ai.callDeadlineMs, 120_000);
  assert.equal(getSettings(db).ai.openaiCompatible.baseUrl, 'https://models.github.ai/inference');
});

// ---------- picture posts ----------

test('a picture post is written by the AI picked for it when that AI has its key, also with only GitHub in the order', async () => {
  const db = freshDb();
  const settings = stored(db, { fallbackChain: ['github_models'] });
  let asked = 0;
  const callAi = async () => { asked += 1; throw new Error('STOP-AFTER-THE-CHOICE'); };
  const post = { id: 'img_000001', kind: 'daily', instructions: null, theme: 'A tip', title: 'A tip', template: null, evidence_ids_json: '[]' };
  await assert.rejects(writeImagePostSpec({ db, secrets: fakeSecrets(['gemini_api_key']), settings, post, callAi }), (err) => err.message === 'STOP-AFTER-THE-CHOICE');
  assert.equal(asked, 1);
});

test('a setup with only a public-work AI counts as set up: the writing of a picture post is public work', async () => {
  const db = freshDb();
  const settings = stored(db, { fallbackChain: ['groq'] }); // a public-work AI is used only when picked
  let asked = null;
  const callAi = async ({ privacyClass }) => { asked = privacyClass; throw new Error('STOP-AFTER-THE-CHOICE'); };
  const post = { id: 'img_000002', kind: 'daily', instructions: null, theme: 'A tip', title: 'A tip', template: null, evidence_ids_json: '[]' };
  await assert.rejects(writeImagePostSpec({ db, secrets: fakeSecrets(['groq_api_key']), settings, post, callAi }), (err) => err.message === 'STOP-AFTER-THE-CHOICE');
  assert.equal(asked, 'public');
  // with the owner's own request the call is private: nothing is sent, and it says why (no template replaces the post)
  await assert.rejects(writeImagePostSpec({ db, secrets: fakeSecrets(['groq_api_key']), settings, post, instructions: 'Shorter, please' }), /only gets public work/);
});

// ---------- the screens ----------

test('the screens know the same closed AI as the server', async () => {
  const { orderClosed, mainClosed } = await import('../public/js/closed-ai.js');
  assert.equal(orderClosed({ fallbackChain: readFallbackChain(['github_models', 'agentrouter']) }), true);
  for (const chain of [['gemini'], ['github_models', 'gemini'], [], undefined, 'github_models']) assert.equal(orderClosed({ fallbackChain: chain }), false, JSON.stringify(chain));
  for (const host of GITHUB_HOSTS) assert.equal(mainClosed({ provider: 'openai_compatible', openaiCompatible: { baseUrl: `https://${host}/inference` } }), true, host);
  assert.equal(mainClosed({ provider: 'openai_compatible', openaiCompatible: { baseUrl: 'https://api.openai.com/v1' } }), false);
  assert.equal(mainClosed({ provider: 'openai_compatible', openaiCompatible: { baseUrl: 'https://models.github.ai.example.test/v1' } }), false);
  assert.equal(mainClosed({ provider: 'gemini', openaiCompatible: { baseUrl: 'https://models.github.ai/inference' } }), false);
});

test('a saved GitHub token does not count as a free AI key on any screen', async () => {
  const legacy = await import('../public/js/views/ai-leg-status.js');
  const v2 = await import('../public/v2/features/settings/ai.model.js');
  const only = (name) => (n) => n === name;
  for (const screen of [legacy, v2]) assert.equal(screen.freeKeyWarning({ freeFallbacks: true, has: only('github_models_token') }), 'none');
});

const settingsWith = (ai) => {
  const s = getSettings(freshDb());
  return { ...s, ai: { ...s.ai, ...ai } };
};
const ORDER_GONE = { fallbackChain: ['github_models'] };
const MAIN_GONE = { provider: 'openai_compatible', openaiCompatible: { ...MAIN.openaiCompatible, baseUrl: 'https://models.github.ai/inference' } };

test('the older Setup page says that the chosen AI is gone', async () => {
  const { closedNotes } = await import('../public/js/views/ai-leg-status.js');
  assert.match(closedNotes(settingsWith(ORDER_GONE)).join(' '), /GitHub closed GitHub Models, the only AI in your free order/);
  assert.match(closedNotes(settingsWith(MAIN_GONE)).join(' '), /GitHub closed GitHub Models, your main AI/);
  assert.deepEqual(closedNotes(settingsWith({})), []);
});

test('the v2 Settings page says that the chosen AI is gone', async () => {
  const view = await import('../public/v2/features/settings/ai.view.js');
  const page = (ai) => String(view.aiHtml({ settings: settingsWith(ai), aiPause: null, problems: [], secrets: { groups: [], connected: [] }, legBudgets: [], tools: null }));
  assert.match(page(ORDER_GONE), /GitHub closed GitHub Models, the only AI in your free order/);
  assert.match(page(MAIN_GONE), /GitHub closed GitHub Models, your main AI/);
  assert.doesNotMatch(page({}), /GitHub closed/);
});

test('the new Settings page says that the chosen AI is gone, and does not claim that a closed main AI writes', async () => {
  const model = await import('../public/v5/features/settings/ai.model.js');
  const { answerText } = await import('../public/v5/features/settings/ai.view.js');
  const notes = model.notesOf({ aiPause: null, freeFallbacks: true, keys: new Set(['gemini_api_key']), ai: settingsWith(ORDER_GONE).ai });
  assert.match(notes.closed.order, /the only AI in your free order/);
  assert.equal(model.notesOf({ aiPause: null, freeFallbacks: true, keys: new Set(['gemini_api_key']), ai: settingsWith({}).ai }).closed, undefined);
  const writer = model.writerOf({ settings: settingsWith({ ...MAIN_GONE, freeFallbacks: false }), keys: new Set(['openai_api_key']), legs: [], lists: {}, pause: null });
  assert.equal(writer.kind, 'closed');
  assert.match(answerText(writer), /GitHub Models, is closed/);
});

test('the keys pages offer no Save for the old token, only Remove when one is saved', async () => {
  const keys = await import('../public/v5/features/settings/keys.model.js');
  const view = await import('../public/v5/features/settings/keys.view.js');
  assert.equal(keys.keyRequest('save', 'github_models_token'), null);
  assert.deepEqual(keys.keyRequest('remove', 'github_models_token'), { method: 'DELETE', path: '/api/secrets/github_models_token' });
  assert.doesNotMatch(String(view.keysSkeletonView()), /id="key-in-github_models_token"|for="key-in-github_models_token"/);
  const row = (configured) => {
    const data = keys.readKeys([{ name: 'github_models_token', configured }]);
    return String(view.keyRegionViews({ keys: { status: 'ready', data }, confirm: null, busy: null, message: null })['row-github_models_token']);
  };
  assert.match(row(true), /data-acc="remove"/);
  assert.doesNotMatch(row(true), /data-acc="(save|replace)"/);
  assert.doesNotMatch(row(false), /<button/);

  const { secretRows } = await import('../public/v2/features/settings/secrets.model.js');
  const { secretsHtml } = await import('../public/v2/features/settings/ai.secrets.js');
  const html = (configured) => String(secretsHtml(secretRows([{ name: 'github_models_token', label: 'x', group: 'AI', configured, removeOnly: true }])));
  assert.doesNotMatch(html(true), /<input|data-action="secret-save"/);
  assert.match(html(true), /data-action="secret-remove"/);
  assert.doesNotMatch(html(false), /<input|<button/);
});
