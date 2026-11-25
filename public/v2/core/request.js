// The ONE place a v2 request is sent and given a time limit. core/dom.js builds `api` from createTransport() and withTimeout(), so every
// `ctx.api`, `lazyApi` and `api` of a v2 page has it; no other v2 file calls fetch (test/v2-request.test.js checks that).
// - A read (GET) waits READ_TIMEOUT_MS, any other call WRITE_TIMEOUT_MS, through an AbortController the wrapper makes; the transport hands its signal to fetch.
// - NO short limit (timeoutFor() gives null) for: an upload (`raw` body: a photo or a voice sample, as slow as the Wi-Fi), a job the laptop does before it
//   answers (a voice preview, an AI reply draft, approve / publish / export / regenerate, planning and making from a slot, image-post work, a backup check
//   or restore, a connection check) and a read that visits other sites or runs checks (the fact pack, the tools list, the live model list).
//   A client timeout there would only invite a second press of something that already runs. A call may still name its own limit: { timeoutMs }, 0 = none.
// - A timeout and a dropped connection become an Error with a plain three-part sentence (what happened, why, what to do) and code 'timeout' / 'offline';
//   a page that leaves (the caller's own signal) stays an AbortError. Nothing else is touched: a server answer (ApiError) passes through as it came.
// Pure at import: no window, no timer is started; the clock is looked up when a request is made.
import { STRINGS } from '../strings/en.js';

export const READ_TIMEOUT_MS = 15_000;
export const WRITE_TIMEOUT_MS = 30_000;

const E = STRINGS.errors;

// [method or null for any, path pattern]: the requests above that must not get the short limit. Paths are matched without the query string.
const NO_SHORT_LIMIT = Object.freeze([
  ['POST', /^\/api\/voices\/kokoro\/preview$/],
  ['POST', /^\/api\/comments\/[^/]+\/draft$/],
  ['POST', /^\/api\/content\/[^/]+\/(?:approve|publish|export|regenerate|variant|fb-version)$/],
  ['POST', /^\/api\/calendar\/(?:generate|[^/]+\/produce)$/],
  ['POST', /^\/api\/image-posts(?:\/|$)/],
  ['POST', /^\/api\/ops\/(?:restore|backup\/(?:verify|vault\/.+))$/],
  ['POST', /^\/api\/cloud\/(?:check|accounts\/check)$/],
  ['GET', /^\/api\/topics\/[^/]+\/factpack$/],
  ['GET', /^\/api\/production\/tools$/],
  ['GET', /^\/api\/ai\/models$/],
]);

const pathOf = (path) => String(path ?? '').split('?')[0];

/** Milliseconds this request may take, or null for no limit. `opts` = the 4th argument of api(): { raw, headers, timeoutMs, signal }. */
export function timeoutFor(method, path, opts = {}) {
  if (typeof opts?.timeoutMs === 'number') return opts.timeoutMs > 0 ? opts.timeoutMs : null;
  if (opts?.raw) return null;
  const verb = String(method ?? 'GET').toUpperCase();
  const p = pathOf(path);
  if (NO_SHORT_LIMIT.some(([m, re]) => (m === null || m === verb) && re.test(p))) return null;
  return verb === 'GET' || verb === 'HEAD' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS;
}

const failure = (code, message) => Object.assign(new Error(message), { code, status: 0 });
const NETWORK_DOWN = /failed to fetch|networkerror|load failed|fetch failed/i; // what Chrome, Firefox and Safari say when fetch cannot reach the app
const plainNetwork = (err) => (err instanceof TypeError && NETWORK_DOWN.test(err.message) ? failure('offline', E.offline) : err);

export const isTimeout = (err) => err?.code === 'timeout';

/** The sentence for a failed load: the specific one for a timeout or a dropped connection, else the page's own sentence. */
export function failText(err, pageSentence) {
  return err?.code === 'timeout' || err?.code === 'offline' ? err.message : pageSentence;
}

/**
 * v2's own request: the same call, headers, envelope and ApiError as the v1 helper (api() in public/js/lib.js), plus an abort signal, which the v1
 * helper cannot take and v1 stays as it is. test/v2-request.test.js holds the two to the same requests and answers.
 * deps: ApiError (the class of lib.js), csrf (the page's token), send (fetch, looked up on each call).
 */
export function createTransport({ ApiError, csrf = '', send = (path, opts) => globalThis.fetch(path, opts) }) {
  return async function transport(method, path, body = undefined, { raw = false, headers = {}, signal } = {}) {
    const opts = { method, headers: { 'X-CSRF-Token': csrf, ...headers } };
    if (signal) opts.signal = signal;
    if (body !== undefined) {
      if (raw) opts.body = body;
      else {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
    }
    const res = await send(path, opts);
    let json = null;
    try {
      json = await res.json();
    } catch (err) {
      if (signal?.aborted) throw err; // cut off while the answer was still arriving: that is the abort, not a bad answer
      throw new ApiError({ message: `Unexpected response (${res.status})` }, res.status);
    }
    if (!json.ok) throw new ApiError(json.error, res.status);
    return json.data;
  };
}

/**
 * Wraps a request function api(method, path, body, opts). deps (tests): timers { setTimeout, clearTimeout }, Controller (AbortController).
 * The wrapper is the same function shape, so a caller changes nothing.
 */
export function withTimeout(call, { timers = globalThis, Controller = globalThis.AbortController } = {}) {
  return async function api(method, path, body, opts) {
    const limit = timeoutFor(method, path, opts);
    if (limit === null) {
      try { return await call(method, path, body, opts); } catch (err) { throw plainNetwork(err); }
    }
    const controller = new Controller();
    const callerSignal = opts?.signal;
    let timedOut = false;
    const onCallerAbort = () => controller.abort(callerSignal.reason);
    if (callerSignal?.aborted) onCallerAbort(); else callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = timers.setTimeout(() => { timedOut = true; controller.abort(); }, limit);
    try {
      return await call(method, path, body, { ...opts, signal: controller.signal });
    } catch (err) {
      if (timedOut && err?.name === 'AbortError') throw failure('timeout', E.timeout);
      throw plainNetwork(err);
    } finally {
      timers.clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  };
}
