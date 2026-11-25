// v2 request timeouts (state coverage, point 2): every v2 request goes through ONE wrapper (public/v2/core/request.js, installed by core/dom.js as
// the `api` of v2), which gives a read ~15 s and a write ~30 s through an AbortController, leaves uploads and long jobs without the short limit,
// and turns a timeout or a dropped connection into a plain three-part sentence (what happened, why, what to do) instead of raw exception text.
// Pure Node: fake timers and a fake api that honours the abort signal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeTimers } from './v2-fake-dom.mjs';
import { STRINGS } from '../public/v2/strings/en.js';

const {
  READ_TIMEOUT_MS, WRITE_TIMEOUT_MS, timeoutFor, createTransport, withTimeout, failText, isTimeout,
} = await import('../public/v2/core/request.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const E = STRINGS.errors;

class ApiErrorLike extends Error { constructor(message, status) { super(message); this.status = status; } }

/** An api() that never answers by itself; it rejects the way fetch does when its signal aborts. */
function hangingApi(calls) {
  return (method, path, body, opts = {}) => new Promise((resolve, reject) => {
    calls.push({ method, path, body, opts });
    opts.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), { once: true });
  });
}

/** timers that record the delay each call asked for, on top of fakeTimers. */
function recordingTimers() {
  const t = fakeTimers();
  const delays = [];
  return { ...t, delays, setTimeout(fn, ms) { delays.push(ms); return t.setTimeout(fn, ms); } };
}

test('the defaults: a read waits 15 s, any other call 30 s', () => {
  assert.equal(READ_TIMEOUT_MS, 15_000);
  assert.equal(WRITE_TIMEOUT_MS, 30_000);
  assert.equal(timeoutFor('GET', '/api/posts'), READ_TIMEOUT_MS);
  assert.equal(timeoutFor('get', '/api/jobs?status=running'), READ_TIMEOUT_MS);
  assert.equal(timeoutFor('PUT', '/api/settings'), WRITE_TIMEOUT_MS);
  assert.equal(timeoutFor('POST', '/api/ops/pause'), WRITE_TIMEOUT_MS);
  assert.equal(timeoutFor('DELETE', '/api/secrets/x'), WRITE_TIMEOUT_MS);
});

test('uploads and long jobs get NO short limit', () => {
  const none = [
    ['POST', '/api/assets?kind=presenter_photo', { raw: true }],
    ['POST', '/api/settings/voice-ref?x=1', { raw: true }],
    ['POST', '/api/voices/kokoro/preview'],
    ['POST', '/api/comments/c1/draft'],
    ['POST', '/api/content/c1/approve'],
    ['POST', '/api/content/c1/publish'],
    ['POST', '/api/content/c1/export'],
    ['POST', '/api/content/c1/regenerate'],
    ['POST', '/api/content/c1/variant'],
    ['POST', '/api/content/c1/fb-version'],
    ['POST', '/api/calendar/generate'],
    ['POST', '/api/calendar/s1/produce'],
    ['POST', '/api/image-posts/p1/rewrite'],
    ['POST', '/api/image-posts/p1/photos/search'],
    ['POST', '/api/ops/restore'],
    ['POST', '/api/ops/backup/verify'],
    ['POST', '/api/ops/backup/vault/restore'],
    ['POST', '/api/cloud/check'],
    ['POST', '/api/cloud/accounts/check'],
    ['GET', '/api/topics/t1/factpack'],
    ['GET', '/api/production/tools'],
    ['GET', '/api/ai/models?provider=gemini'],
  ];
  for (const [method, p, opts] of none) assert.equal(timeoutFor(method, p, opts), null, `${method} ${p}`);
});

test('a call may name its own limit; 0 means none', () => {
  assert.equal(timeoutFor('GET', '/api/posts', { timeoutMs: 5_000 }), 5_000);
  assert.equal(timeoutFor('GET', '/api/posts', { timeoutMs: 0 }), null);
  assert.equal(timeoutFor('POST', '/api/content/c1/publish', { timeoutMs: 60_000 }), 60_000);
});

test('a slow read is aborted at 15 s with the specific sentence, a code and no status', async () => {
  const calls = [];
  const timers = recordingTimers();
  const api = withTimeout(hangingApi(calls), { timers });
  const pending = api('GET', '/api/posts');
  const settled = assert.rejects(pending, (err) => {
    assert.equal(err.code, 'timeout');
    assert.equal(err.message, E.timeout);
    assert.equal(isTimeout(err), true);
    assert.notEqual(err.name, 'AbortError', 'a timeout is not a cancelled page');
    return true;
  });
  assert.deepEqual(timers.delays, [READ_TIMEOUT_MS]);
  assert.equal(calls[0].opts.signal.aborted, false);
  timers.advance(READ_TIMEOUT_MS - 1);
  assert.equal(calls[0].opts.signal.aborted, false, 'not yet');
  timers.advance(1);
  assert.equal(calls[0].opts.signal.aborted, true, 'the AbortController fired');
  await settled;
});

test('a write is aborted at 30 s', async () => {
  const calls = [];
  const timers = recordingTimers();
  const api = withTimeout(hangingApi(calls), { timers });
  const settled = assert.rejects(api('PUT', '/api/settings', { a: 1 }), (err) => err.code === 'timeout');
  assert.deepEqual(timers.delays, [WRITE_TIMEOUT_MS]);
  assert.deepEqual(calls[0].body, { a: 1 }, 'the body goes through as it was');
  timers.advance(WRITE_TIMEOUT_MS);
  await settled;
});

test('an exempt request starts no timer and gets no signal of its own', async () => {
  const calls = [];
  const timers = recordingTimers();
  const api = withTimeout((m, p, b, o) => { calls.push({ m, p, o }); return Promise.resolve('done'); }, { timers });
  assert.equal(await api('POST', '/api/content/c1/publish', {}), 'done');
  assert.equal(await api('POST', '/api/assets?kind=x', new Uint8Array(3), { raw: true, headers: { 'Content-Type': 'image/png' } }), 'done');
  assert.deepEqual(timers.delays, [], 'no timer');
  assert.equal(calls[1].o.raw, true, 'the upload options are untouched');
  assert.deepEqual(calls[1].o.headers, { 'Content-Type': 'image/png' });
  assert.equal(calls[0].o?.signal, undefined);
});

test('an answer clears the timer and returns the data; an api error passes through untouched', async () => {
  const timers = recordingTimers();
  const ok = withTimeout(() => Promise.resolve({ id: 1 }), { timers });
  assert.deepEqual(await ok('GET', '/api/posts'), { id: 1 });
  assert.equal(timers.pending(), 0, 'the timer is gone after an answer');
  const refused = new ApiErrorLike('Title is too short.', 400);
  const bad = withTimeout(() => Promise.reject(refused), { timers });
  await assert.rejects(bad('PUT', '/api/settings', {}), (err) => err === refused);
  assert.equal(timers.pending(), 0, 'the timer is gone after a refusal');
});

test('a page that leaves (the caller aborts) stays a cancel, not a timeout; the caller signal is honoured', async () => {
  const calls = [];
  const timers = recordingTimers();
  const api = withTimeout(hangingApi(calls), { timers });
  const mine = new AbortController();
  const settled = assert.rejects(api('GET', '/api/posts', undefined, { signal: mine.signal }), (err) => err.name === 'AbortError' && err.code !== 'timeout');
  mine.abort();
  await settled;
  assert.equal(timers.pending(), 0);
});

test('a dropped connection says it plainly; the raw browser text is never shown', async () => {
  const timers = recordingTimers();
  const api = withTimeout(() => Promise.reject(new TypeError('Failed to fetch')), { timers });
  await assert.rejects(api('GET', '/api/posts'), (err) => {
    assert.equal(err.code, 'offline');
    assert.equal(err.message, E.offline);
    assert.doesNotMatch(err.message, /fetch|TypeError/i);
    return true;
  });
});

test('failText: a timeout or a dropped connection shows its own sentence on a failed load; anything else keeps the page sentence', () => {
  const page = 'Automations did not load. Try again.';
  assert.equal(failText(Object.assign(new Error('x'), { code: 'timeout', message: E.timeout }), page), E.timeout);
  assert.equal(failText(Object.assign(new Error('x'), { code: 'offline', message: E.offline }), page), E.offline);
  assert.equal(failText(new Error('boom'), page), page);
  assert.equal(failText(undefined, page), page);
});

test('the timeout and offline sentences have three parts, in plain words', () => {
  for (const key of ['timeout', 'offline']) {
    const text = E[key];
    assert.ok((text.match(/[.!?](\s|$)/g) ?? []).length >= 3, `${key}: what happened, why, what to do`);
    assert.match(text, /try again|check/i, `${key}: says what to do`);
    assert.doesNotMatch(text, /something went wrong|abort|exception|HTTP|\b\d{3}\b/i, key);
  }
});

test('ONE shared place: only core/request.js calls fetch in v2, and the v2 door builds api from it', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const callers = walk(path.join(ROOT, 'public/v2')).filter((f) => /\b(?:fetch|XMLHttpRequest)\s*\(|new XMLHttpRequest/.test(strip(fs.readFileSync(f, 'utf8'))));
  assert.deepEqual(callers.map((f) => path.relative(ROOT, f).split(path.sep).join('/')), ['public/v2/core/request.js']);
  const dom = strip(fs.readFileSync(path.join(ROOT, 'public/v2/core/dom.js'), 'utf8'));
  assert.match(dom, /export const api = withTimeout\(createTransport\(/);
  assert.doesNotMatch(/export \{[^}]*\} from '\.\.\/\.\.\/js\/lib\.js'/.exec(dom)[0], /\bapi\b/, 'the v1 api is not handed to v2');
});

// ---------- v2's request against the v1 one: v1 is not changed, and v2 asks and answers the same way ----------
globalThis.document = { querySelector: (sel) => (sel.includes('csrf-token') ? { content: 'tok-1' } : null), addEventListener() {}, getElementById: () => null, documentElement: { dataset: {} } };
globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const v1 = await import('../public/js/lib.js');
const door = await import('../public/v2/core/dom.js');

const reply = (status, json) => ({ status, json: async () => { if (json === undefined) throw new SyntaxError('not json'); return json; } });
async function withFetch(fake, run) {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try { return await run(); } finally { globalThis.fetch = real; }
}
const outcome = async (promise) => {
  try { return { data: await promise }; } catch (e) {
    return { isApiError: e instanceof v1.ApiError, message: e.message, code: e.code, hint: e.hint, details: e.details, status: e.status };
  }
};

test('v2 sends the same request and gives the same answer or ApiError as the v1 api()', async () => {
  const transport = createTransport({ ApiError: v1.ApiError, csrf: 'tok-1' });
  const calls = [
    ['GET', '/api/posts'],
    ['PUT', '/api/settings', { a: 1 }],
    ['POST', '/api/assets?kind=x', new Uint8Array([1, 2]), { raw: true, headers: { 'Content-Type': 'image/png' } }],
    ['DELETE', '/api/secrets/x'],
  ];
  const answers = [
    reply(200, { ok: true, data: { id: 7 } }),
    reply(400, { ok: false, error: { code: 'invalid', message: 'No.', hint: 'Try this.', details: ['d'] } }),
    reply(403, { ok: false, error: { code: 'laptop_only', message: 'Backups are made on the laptop.' } }),
    reply(403, { ok: false, error: { code: 'laptop_only' } }),
    reply(500, undefined),
  ];
  for (const call of calls) {
    for (const answer of answers) {
      const sent = [];
      const fake = async (p, o) => { sent.push([p, o]); return answer; };
      const old = await withFetch(fake, () => outcome(v1.api(...call)));
      const now = await withFetch(fake, () => outcome(transport(...call)));
      assert.deepEqual(sent[1], sent[0], `${call[0]} ${call[1]}: the same path, method, headers and body`);
      assert.deepEqual(now, old, `${call[0]} ${call[1]} ${answer.status}`);
    }
  }
});

test('the real v2 door: a read carries an abort signal and the page token; an exempt write carries no signal', async () => {
  const sent = [];
  await withFetch(async (p, o) => { sent.push(o); return reply(200, { ok: true, data: 1 }); }, async () => {
    assert.equal(await door.api('GET', '/api/posts'), 1);
    assert.equal(await door.api('POST', '/api/content/c1/publish', {}), 1);
  });
  assert.equal(sent[0].headers['X-CSRF-Token'], 'tok-1');
  assert.ok(sent[0].signal instanceof AbortSignal);
  assert.equal('signal' in sent[1], false);
});

test('a limit that fires while the answer is still arriving is a timeout, not "Unexpected response"', async () => {
  const timers = recordingTimers();
  const send = async (_p, { signal }) => ({ status: 200, json: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })) });
  const api = withTimeout(createTransport({ ApiError: v1.ApiError, send }), { timers });
  const settled = assert.rejects(api('GET', '/api/posts'), (err) => err.code === 'timeout' && err.message === E.timeout);
  await new Promise((r) => setImmediate(r));
  timers.advance(READ_TIMEOUT_MS);
  await settled;
});
