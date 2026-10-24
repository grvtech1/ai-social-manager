// Tests for the in-process provider health tracker and the GET /api/ai/health endpoint.
// No network calls, no secrets, no prompts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordProviderHealth, getProviderHealth, getAllProviderHealth, clearProviderHealth } from '../src/ai/provider-health.js';
import { createRouter } from '../src/web/http.js';
import { registerAiHealth } from '../src/web/api-ai-health.js';

// ── Provider health tracker ──────────────────────────────────────────────────

test('initially all providers unknown (no records)', () => {
  clearProviderHealth();
  assert.deepEqual(getAllProviderHealth(), [], 'empty before any records');
  assert.equal(getProviderHealth('gemini'), null, 'unknown provider returns null');
});

test('recordProviderHealth ok → getProviderHealth returns ok status', () => {
  clearProviderHealth();
  recordProviderHealth('gemini', { status: 'ok' });
  const h = getProviderHealth('gemini');
  assert.equal(h.status, 'ok');
  assert.equal(h.name, 'gemini');
  assert.equal(h.until, null, 'until is null for ok status');
});

test('recordProviderHealth quota → stores resetAt as until', () => {
  clearProviderHealth();
  const resetAt = new Date(Date.now() + 3600_000).toISOString();
  recordProviderHealth('gemini', { status: 'quota', resetAt });
  const h = getProviderHealth('gemini');
  assert.equal(h.status, 'quota');
  assert.equal(h.until, resetAt, 'until equals the resetAt for quota status');
});

test('recordProviderHealth no_credit → stores until timestamp', () => {
  clearProviderHealth();
  const until = new Date(Date.now() + 12 * 3600_000).toISOString();
  recordProviderHealth('openai_compatible', { status: 'no_credit', until });
  const h = getProviderHealth('openai_compatible');
  assert.equal(h.status, 'no_credit');
  assert.equal(h.until, until);
});

test('recordProviderHealth error → stores short code, until is null', () => {
  clearProviderHealth();
  recordProviderHealth('github_models', { status: 'error', code: 'ai_rate_limited' });
  const h = getProviderHealth('github_models');
  assert.equal(h.status, 'error');
  assert.equal(h.code, 'ai_rate_limited');
  assert.equal(h.until, null);
});

test('getAllProviderHealth returns all recorded providers', () => {
  clearProviderHealth();
  recordProviderHealth('gemini', { status: 'ok' });
  recordProviderHealth('openai_compatible', { status: 'no_credit', until: new Date().toISOString() });
  const all = getAllProviderHealth();
  assert.equal(all.length, 2);
  const names = all.map((h) => h.name).sort();
  assert.deepEqual(names, ['gemini', 'openai_compatible']);
});

test('recording the same provider again overwrites the previous state', () => {
  clearProviderHealth();
  recordProviderHealth('gemini', { status: 'error', code: 'ai_quota' });
  recordProviderHealth('gemini', { status: 'ok' });
  const all = getAllProviderHealth();
  assert.equal(all.length, 1, 'only one record for gemini');
  assert.equal(all[0].status, 'ok', 'latest state wins');
});

// ── GET /api/ai/health endpoint ───────────────────────────────────────────────

function makeReq() {
  return { method: 'GET', url: '/api/ai/health', headers: {} };
}

function captureResponse(router, req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const res = {
      statusCode: 200,
      writeHead: (code) => { res.statusCode = code; },
      end: (chunk) => {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        try {
          resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()) });
        } catch { resolve({ status: res.statusCode, raw: Buffer.concat(chunks).toString() }); }
      },
    };
    const url = new URL(req.url, 'http://localhost');
    const match = router.match(req.method, url.pathname);
    if (!match) { reject(new Error(`No route for ${req.method} ${req.url}`)); return; }
    Promise.resolve(match.handler(req, res, match.params)).catch(reject);
  });
}

test('GET /api/ai/health returns { ok: true, data: { providers: [...] } }', async () => {
  clearProviderHealth();
  recordProviderHealth('gemini', { status: 'ok' });
  const resetAt = new Date(Date.now() + 3600_000).toISOString();
  recordProviderHealth('openai_compatible', { status: 'quota', resetAt });

  const router = createRouter();
  registerAiHealth(router, {});

  const { status, body } = await captureResponse(router, makeReq());
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.data.providers), 'providers is an array');
  const providers = body.data.providers;
  const gemini = providers.find((p) => p.name === 'gemini');
  assert.equal(gemini?.status, 'ok');
  const oai = providers.find((p) => p.name === 'openai_compatible');
  assert.equal(oai?.status, 'quota');
  assert.equal(oai?.until, resetAt);
});

test('GET /api/ai/health with no recorded providers returns empty array', async () => {
  clearProviderHealth();
  const router = createRouter();
  registerAiHealth(router, {});

  const { body } = await captureResponse(router, makeReq());
  assert.deepEqual(body.data.providers, []);
});
