import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { localAiOrigin, listLocalModels, localStructured } from '../src/ai/local.js';
import { aiConfigured, structuredCall } from '../src/ai/llm.js';

const schema = z.object({ answer: z.string() });
const cfg = () => ({ ai: { local: { baseUrl: 'http://localhost:11434', model: 'qwen-small:2b', contextTokens: 8192, maxOutputTokens: 1024, threads: 2, timeoutSeconds: 15 } } });
const response = (body) => new Response(JSON.stringify(body), { status: 200 });
const tags = { models: [{ name: 'qwen-small:2b', size: 1500000000, details: { parameter_size: '2B' } }] };
const info = { model_info: { 'general.parameter_count': 2000000000 }, capabilities: ['completion'] };
const answer = { done: true, message: { content: '{"answer":"usable draft"}' }, prompt_eval_count: 50, eval_count: 20 };

function server({ tagList = tags, metadata = info, output = answer } = {}) {
  const calls = [];
  return { calls, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    assert.match(url, /^http:\/\/127\.0\.0\.1:11434\/api\/(tags|show|chat)$/);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined);
    const route = new URL(url).pathname;
    return response(route === '/api/tags' ? tagList : route === '/api/show' ? metadata : output);
  } };
}
const ask = (settings, fetchImpl) => localStructured({ settings, model: settings.ai.local.model, system: 'Make a useful draft.', user: 'Explain the supplied fact.', schema, fetchImpl });

test('local origin refuses DNS tricks, credentials, remote hosts, paths and normalized numeric aliases', () => {
  for (const bad of ['https://api.example/v1', 'http://localhost.evil:11434', 'http://127.0.0.1@evil:11434', 'http://127.1:11434', 'http://2130706433:11434', 'http://127.0.0.1:11434/else', 'http://localhost:11434/?x=1', 'http://localhost:99999', 'http://[::ffff:127.0.0.1]:11434']) assert.throws(() => localAiOrigin(bad), /Local AI/);
  assert.equal(localAiOrigin('http://localhost:11434/'), 'http://127.0.0.1:11434');
  assert.equal(localAiOrigin('http://[::1]:11434'), 'http://[::1]:11434');
});

test('listing offers only installed small local models and makes no inference or pull', async () => {
  const s = server({ tagList: { models: [...tags.models, { name: 'large:8b', size: 5e9 }, { name: 'remote:cloud', size: 1 }, { name: 'tiny', size: 0 }, { name: 'cloud-alias', size: 100, remote_host: 'https://ollama.com' }] } });
  const out = await listLocalModels(cfg(), s);
  assert.equal(out.ready, true);
  assert.deepEqual(out.models.map((m) => m.id), ['qwen-small:2b']);
  assert.equal(s.calls.length, 1);
  const offline = await listLocalModels(cfg(), { fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(offline.ready, false);
  assert.deepEqual(offline.models, []);
  assert.equal(offline.source, 'unavailable');
});

test('native local structured generation constrains CPU, schema, memory and model lifetime', async () => {
  const s = server();
  const out = await ask(cfg(), s.fetchImpl);
  assert.deepEqual(out.data, { answer: 'usable draft' });
  const body = JSON.parse(s.calls[2].options.body);
  assert.equal(body.format.type, 'object');
  assert.equal(body.stream, false);
  assert.equal(body.think, false);
  assert.equal(body.keep_alive, 0);
  assert.equal(body.options.num_gpu, 0);
  assert.equal(body.options.num_thread, 2);
  assert.equal(body.options.num_ctx, 8192);
});

test('cloud aliases and absent model files are rejected before any prompt is sent', async () => {
  for (const metadata of [{ ...info, remote_host: 'https://ollama.com' }, { capabilities: ['completion'] }, { model_info: { x: 1 }, capabilities: ['embedding'] }]) {
    const s = server({ metadata });
    await assert.rejects(ask(cfg(), s.fetchImpl), /verified local text model/);
    assert.equal(s.calls.length, 2);
    assert.ok(s.calls.every((c) => !String(c.options.body).includes('supplied fact')));
  }
  const s = server({ tagList: { models: [] } });
  await assert.rejects(ask(cfg(), s.fetchImpl), /not installed/);
  assert.equal(s.calls.length, 1);
});

test('malformed, incomplete, truncated and schema-invalid answers are not used', async () => {
  for (const output of [{ ...answer, done: false }, { ...answer, done_reason: 'length' }, { ...answer, message: { content: 'not JSON' } }, { ...answer, message: { content: '{"other":true}' } }]) {
    await assert.rejects(ask(cfg(), server({ output }).fetchImpl), (e) => e.code === 'ai_bad_output');
  }
  const s = server();
  await assert.rejects(localStructured({ settings: cfg(), model: 'qwen-small:2b', system: 'x'.repeat(30000), user: 'x', schema, fetchImpl: s.fetchImpl }), (e) => e.code === 'local_ai_context');
  assert.equal(s.calls.length, 0, 'overfull context never sends a prompt');
});

test('whole local call deadline stops a stalled request', async () => {
  const settings = cfg(); settings.ai.local.timeoutSeconds = 0.02;
  await assert.rejects(ask(settings, async (_url, { signal }) => {
    await new Promise((_, reject) => {
      // A real pending fetch owns a socket. Keep the fake transport referenced too:
      // AbortSignal.timeout alone is unref'ed and can let an isolated test process exit early.
      const transport = setTimeout(() => reject(new Error('fake transport was not aborted')), 5000);
      signal.addEventListener('abort', () => { clearTimeout(transport); reject(signal.reason); }, { once: true });
    });
  }), /could not finish/);
});

test('local main AI bypasses task cloud picks, uses no secrets and records ₹0; failure never falls back', async (t) => {
  const db = freshDb('local-ai');
  const settings = settingsFor(db, { ai: { provider: 'local', local: { model: 'qwen-small:2b' }, freeFallbacks: true, cacheResponses: true } });
  const s = server();
  t.mock.method(globalThis, 'fetch', s.fetchImpl);
  const secrets = { has() { throw new Error('no secret access'); }, get() { throw new Error('no secret access'); } };
  const call = { db, secrets, settings, task: 'script', system: 'draft', user: 'supplied fact', schema, schemaName: 'test.local.v1' };
  assert.equal(aiConfigured(settings), true);
  const first = await structuredCall(call);
  assert.deepEqual([first.provider, first.usd, first.cached], ['local', 0, false]);
  const second = await structuredCall(call);
  assert.equal(second.cached, true);
  assert.equal(s.calls.length, 3);
  assert.equal(db.get('SELECT SUM(actual_usd) AS usd FROM cost_ledger').usd, 0);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  await assert.rejects(structuredCall({ ...call, user: 'new input' }), /Local AI/);
  db.close();
});

test('local settings reject unsafe endpoints and oversized resource settings', () => {
  const db = freshDb('local-settings');
  const accepted = settingsFor(db, { aiEdit: { ai: 'local' }, production: { timing: { method: 'faster-whisper' } } });
  assert.equal(accepted.aiEdit.ai, 'local', 'the actual persisted AI Edit setting supports local mode');
  assert.equal(accepted.production.timing.method, 'faster-whisper');
  for (const local of [{ baseUrl: 'http://example.com' }, { threads: 32 }, { contextTokens: 64000 }, { maxOutputTokens: 64000 }]) assert.throws(() => settingsFor(db, { ai: { local } }));
  db.close();
});
