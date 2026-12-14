// Step 0 (v3 plan): the read-only preflight panel. Each check with fakes, then GET /api/preflight. No network, no writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { MIN_FREE_BYTES } from '../src/ops/prune.js';
import { recordToolCall } from '../src/ops/tool-calls.js';
import { plainProblems } from './v5-strings-scan.js';
import { createRouter } from '../src/web/http.js';
import { registerPreflight, PREFLIGHT_CACHE_MS } from '../src/web/api-preflight.js';
import {
  diskCheck, driveChecks, ffmpegCheck, whisperCheck, zonosCheck, tokenChecks, kaggleCheck, aiCheck, runPreflight,
} from '../src/ops/preflight.js';

const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const DAY = 86_400_000;
const statfsFree = (bytes) => () => ({ bavail: bytes / 4096, bsize: 4096 });
const LEVELS = ['ok', 'warn', 'block'];
const shape = (c) => typeof c.id === 'string' && LEVELS.includes(c.level) && c.ok === (c.level === 'ok') && typeof c.message === 'string' && typeof c.fix === 'string';

test('disk: below the render floor blocks with the disk guard\'s own words; above it is ok', () => {
  const low = diskCheck({ dir: 'C:\\data', statfs: statfsFree(MIN_FREE_BYTES - 1e9) });
  assert.equal(low.level, 'block');
  assert.match(low.message, /disk is nearly full/i);
  assert.match(low.fix, /Free some space/);
  const fine = diskCheck({ dir: 'C:\\data', statfs: statfsFree(MIN_FREE_BYTES + 2e9) });
  assert.equal(fine.level, 'ok');
  assert.match(fine.message, /GB free/);
  assert.ok(shape(low) && shape(fine));
});

test('second drive: a configured D: path that is missing warns "D: is not connected" and names what needs it', () => {
  const tools = { reelEngineScratchDir: 'D:\\reel-engine-scratch', zonosDir: 'D:/ai-tools/zonos3', pythonExe: 'C:\\py\\python.exe', piperExe: '' };
  const missing = driveChecks({ tools, dataDir: 'C:\\app\\data', exists: (p) => !/^D:/i.test(p) });
  assert.equal(missing.length, 1);
  assert.equal(missing[0].id, 'drive-d');
  assert.equal(missing[0].level, 'warn');
  assert.equal(missing[0].message, 'The second drive is not connected');
  assert.match(missing[0].fix, /^Plug in the second drive\./);
  assert.equal(driveChecks({ tools, dataDir: 'C:\\app\\data', exists: () => true })[0].level, 'ok');
  assert.deepEqual(driveChecks({ tools: { pythonExe: 'C:\\py.exe' }, dataDir: 'C:\\app\\data', exists: () => true }), []);
});

test('tools: FFmpeg missing blocks; Whisper and ZONOS missing warn with the fix', () => {
  assert.equal(ffmpegCheck({ version: () => 'ffmpeg version 8.0' }).level, 'ok');
  const ff = ffmpegCheck({ version: () => null });
  assert.equal(ff.level, 'block');
  assert.equal(ff.message, 'The video tools are missing, so videos cannot be made');
  assert.equal(whisperCheck({ ready: () => true }).level, 'ok');
  assert.equal(whisperCheck({ ready: () => false }).level, 'warn');
  assert.equal(zonosCheck({ zonos: () => ({ missing: [] }) }).level, 'ok');
  const z = zonosCheck({ zonos: () => ({ missing: ['ZONOS is not set up on this PC (zonosDir in data\\local-tools.json)'] }) });
  assert.equal(z.level, 'warn');
  assert.match(z.message, /cloned voice is not set up/);
});

test('tokens: expired blocks, ending within 7 days warns, YouTube is judged by its error only, token values never shown', () => {
  const accounts = [
    { platform: 'instagram', status: 'connected', token_expires_at: new Date(NOW + 3 * DAY).toISOString(), last_error: null },
    { platform: 'youtube', status: 'connected', token_expires_at: new Date(NOW - DAY).toISOString(), last_error: null },
    { platform: 'facebook', status: 'connected', token_expires_at: null, last_error: 'invalid_grant: token EAAB-secret-value revoked' },
  ];
  const checks = tokenChecks({ accounts, now: NOW, timeZone: 'Asia/Kolkata' });
  const by = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.equal(by['token-instagram'].level, 'warn');
  assert.match(by['token-instagram'].message, /^Instagram sign-in ends /);
  assert.equal(by['token-youtube'].level, 'ok', 'the 1-hour YouTube access token renews on use');
  assert.equal(by['token-facebook'].level, 'block');
  assert.doesNotMatch(JSON.stringify(checks), /EAAB|secret-value/);
  const ended = tokenChecks({ accounts: [{ platform: 'instagram', status: 'connected', token_expires_at: new Date(NOW - DAY).toISOString() }], now: NOW, timeZone: 'Asia/Kolkata' });
  assert.equal(ended[0].level, 'block');
  assert.equal(ended[0].message, 'Instagram sign-in has ended');
  assert.deepEqual(tokenChecks({ accounts: [{ platform: 'instagram', status: 'disconnected' }], now: NOW, timeZone: 'UTC' }), [], 'a platform he does not use is not a problem');
  assert.ok(checks.every(shape));
});

test('kaggle: hours this week of the busiest account; over budget warns', () => {
  const fine = kaggleCheck({ usage: { alice: 120, bob: 300 }, budgetMinutes: 1800, over: () => false });
  assert.equal(fine.level, 'ok');
  assert.match(fine.message, /5\.0 of 30 GPU hours/);
  assert.doesNotMatch(fine.message, /alice|bob/, 'account names stay out');
  assert.equal(kaggleCheck({ usage: { bob: 1790 }, budgetMinutes: 1800, over: () => true }).level, 'warn');
  assert.equal(kaggleCheck({ usage: {}, budgetMinutes: 1800, over: () => false }).level, 'ok');
});

const aiCalls = (failed, total) => [...Array(failed).fill({ provider: 'gemini', ok: 0 }), ...Array(total - failed).fill({ provider: 'openrouter', ok: 1 })];

test('AI providers: warns only when MORE than 20% of the calls failed AND at least 3 failed', () => {
  assert.equal(aiCheck({ calls: aiCalls(3, 10) }).level, 'warn', '3 of 10 = 30%');
  assert.equal(aiCheck({ calls: aiCalls(2, 10) }).level, 'ok', '20% exactly is not more than 20%');
  assert.equal(aiCheck({ calls: aiCalls(2, 3) }).level, 'ok', 'below the minimum of 3 failures');
  assert.equal(aiCheck({ calls: aiCalls(3, 20) }).level, 'ok', '3 of 20 = 15%');
  assert.equal(aiCheck({ calls: aiCalls(4, 20) }).level, 'ok', '4 of 20 = 20% exactly');
  assert.equal(aiCheck({ calls: aiCalls(5, 20) }).level, 'warn', '5 of 20 = 25%');
});

test('AI providers: no record yet is ok; 3 or more failures in 24 h (most calls) warn with the providers named', () => {
  assert.equal(aiCheck({ calls: null }).level, 'ok');
  assert.equal(aiCheck({ calls: [] }).level, 'ok');
  const bad = aiCheck({ calls: [{ provider: 'gemini', ok: 0 }, { provider: 'gemini', ok: 0 }, { provider: 'openrouter', ok: 0 }, { provider: 'gemini', ok: 1 }] });
  assert.equal(bad.level, 'warn');
  assert.match(bad.message, /3 AI calls failed in the last 24 hours \(gemini 2, openrouter 1\)/);
});

test('runPreflight: every check has the shape; one check that throws becomes a warning, not a crash', () => {
  const db = freshDb('preflight');
  const deps = { statfs: statfsFree(MIN_FREE_BYTES + 1e9), tools: {}, dataDir: 'C:\\data', exists: () => true, ffmpegVersion: () => 'ffmpeg 8', whisperReady: () => { throw new Error('boom'); }, zonos: () => ({ missing: [] }), kaggleUsage: () => ({}) };
  const checks = runPreflight({ db, settings: settingsFor(db), now: NOW, deps });
  assert.ok(checks.length >= 6);
  assert.ok(checks.every(shape), JSON.stringify(checks));
  const w = checks.find((c) => c.id === 'whisper');
  assert.equal(w.level, 'warn');
  assert.match(w.message, /could not be checked/);
});

test('runPreflight reads recent provider failures from tool_calls', () => {
  const db = freshDb('preflight');
  for (let i = 0; i < 3; i += 1) recordToolCall(db, { kind: 'llm', provider: 'gemini', startedMs: NOW - 3_600_000, durationMs: 10, ok: false, errorCode: 'ai_unavailable' });
  recordToolCall(db, { kind: 'llm', provider: 'gemini', startedMs: NOW - 3 * DAY, durationMs: 10, ok: false, errorCode: 'old' });
  const deps = { statfs: statfsFree(MIN_FREE_BYTES + 1e9), tools: {}, exists: () => true, ffmpegVersion: () => 'x', whisperReady: () => true, zonos: () => ({ missing: [] }), kaggleUsage: () => ({}) };
  const ai = runPreflight({ db, settings: settingsFor(db), now: NOW, deps }).find((c) => c.id === 'ai');
  assert.equal(ai.level, 'warn');
  assert.match(ai.message, /^3 AI calls failed/);
});

function capture(router, url) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const res = {
      statusCode: 200,
      writeHead: (code) => { res.statusCode = code; },
      setHeader() {},
      end: (chunk) => { if (chunk) chunks.push(Buffer.from(chunk)); resolve({ status: res.statusCode, raw: Buffer.concat(chunks).toString() }); },
    };
    const match = router.match('GET', url);
    if (!match) { reject(new Error(`No route for GET ${url}`)); return; }
    Promise.resolve(match.handler({ method: 'GET', url, headers: {} }, res, match.params)).catch(reject);
  });
}

test('GET /api/preflight answers { ok: true, data: { checks } } and never shows a token or an account error text', async () => {
  const db = freshDb('preflight');
  db.run("INSERT OR REPLACE INTO accounts (platform, status, token_expires_at, last_error) VALUES ('youtube', 'connected', NULL, 'invalid_grant ya29.secret-token')");
  const router = createRouter();
  registerPreflight(router, { db, getSettings: () => settingsFor(db) });
  const { status, raw } = await capture(router, '/api/preflight');
  assert.equal(status, 200);
  const body = JSON.parse(raw);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.data.checks) && body.data.checks.length >= 6);
  assert.ok(body.data.checks.every(shape));
  assert.equal(body.data.checks.find((c) => c.id === 'token-youtube').level, 'block');
  assert.doesNotMatch(raw, /ya29|secret-token/);
});

test('GET /api/preflight is computed at most once a minute on the server', async () => {
  let runs = 0;
  let clock = 5_000_000;
  const router = createRouter();
  registerPreflight(router, { db: {}, getSettings: () => ({}) }, { run: () => { runs += 1; return [{ id: `run-${runs}`, ok: true, level: 'ok', message: 'm', fix: '' }]; }, now: () => clock });
  const ids = async () => JSON.parse((await capture(router, '/api/preflight')).raw).data.checks.map((c) => c.id);
  assert.deepEqual(await ids(), ['run-1']);
  clock += PREFLIGHT_CACHE_MS - 1_000;
  assert.deepEqual(await ids(), ['run-1'], 'still the cached answer inside the minute');
  clock += 2_000;
  assert.deepEqual(await ids(), ['run-2'], 'a fresh run after the minute');
  assert.equal(runs, 2);
  assert.equal(PREFLIGHT_CACHE_MS, 60_000);
});

test('cloned voice: each missing part gets its own plain message and fix (no file names)', () => {
  const row = (engineMissing, refMissing) => zonosCheck({ zonos: () => ({ missing: ['x'], engineMissing, refMissing }) });
  const engine = row(true, false);
  const clip = row(false, true);
  const both = row(true, true);
  assert.equal(engine.message, 'The voice engine files are missing on this PC');
  assert.equal(clip.message, 'Your voice clip was not found');
  assert.equal(both.message, 'The voice engine files and your voice clip are missing on this PC');
  assert.match(engine.fix, /voice folder in the tools file of the app/);
  assert.match(clip.fix, /voice clip folder in the tools file of the app/);
  for (const c of [engine, clip, both]) {
    assert.equal(c.id, 'zonos');
    assert.equal(c.level, 'warn');
    assert.match(c.fix, /second drive/);
  }
  assert.equal(new Set([engine.message, clip.message, both.message]).size, 3);
  assert.equal(zonosCheck({ zonos: () => ({ missing: [], engineMissing: false, refMissing: false }) }).level, 'ok');
  assert.equal(zonosCheck({ zonos: () => ({ missing: ['x'] }) }).message, 'Your cloned voice is not set up on this PC', 'no flags: the general sentence');
});

test('two extra drives: each row says which one (second, third) and keeps its id; a connected one is ok', () => {
  const tools = { reelEngineScratchDir: 'E:\\scratch', zonosDir: 'D:/tools/zonos', pythonExe: 'C:\\py\\python.exe' };
  const rows = driveChecks({ tools, dataDir: 'C:\\app\\data', exists: () => false });
  assert.deepEqual(rows.map((r) => r.id), ['drive-d', 'drive-e'], 'in drive order');
  assert.deepEqual(rows.map((r) => r.message), ['The second drive is not connected', 'The third drive is not connected']);
  assert.match(rows[0].fix, /^Plug in the second drive\./);
  assert.match(rows[1].fix, /^Plug in the third drive\./);
  assert.equal(new Set(rows.map((r) => r.fix)).size, 2);
  const half = driveChecks({ tools, dataDir: 'C:\\app\\data', exists: (p) => /^D:/i.test(p) });
  assert.deepEqual(half.map((r) => r.level), ['ok', 'warn']);
  assert.equal(half[1].message, 'The third drive is not connected');
});

test('the blocking video-tools row tells what to do', () => {
  assert.equal(ffmpegCheck({ version: () => null }).fix, 'Run the app setup again: the same setup step you ran when you first installed the app.');
});

test('a check that cannot run says so in plain words, with no tool name (and keeps its id)', () => {
  const boom = () => { throw new Error('secret detail'); };
  const rows = runPreflight({
    db: { all: boom }, settings: { publishing: { timezone: 'UTC' } }, log: { warn: () => {} },
    deps: { dataDir: 'C:\\app\\data', statfs: () => ({ bavail: 1e9, bsize: 4096 }), tools: { zonosDir: 'D:\\z' }, exists: boom, ffmpegVersion: boom, whisperReady: boom, zonos: boom, kaggleUsage: boom },
  });
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  const labels = { drive: 'The extra drives', ffmpeg: 'The video tools', whisper: 'Speech reading', zonos: 'Your cloned voice', tokens: 'Account sign-ins', kaggle: 'The Kaggle hours' };
  for (const [id, label] of Object.entries(labels)) {
    assert.equal(by[id]?.message, `${label} could not be checked`, id);
    assert.equal(by[id].fix, 'Restart the app and check again.');
    assert.equal(by[id].level, 'warn');
  }
  assert.doesNotMatch(JSON.stringify(rows), /secret detail/);
  const bad = rows.flatMap((r) => [r.message, r.fix].flatMap((t) => plainProblems(t).map((name) => `${r.id}: ${name}: ${t}`)));
  assert.deepEqual(bad, []);
});
