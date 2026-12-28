// The ONE place a v2 request is sent, and where a read gets its time limit. core/dom.js builds `api` from createTransport() and withTimeout(), so every
// `ctx.api`, `lazyApi` and `api` of a v2 page has it; no other v2 file calls fetch (test/v2-request.test.js checks that).
// - A read (GET, HEAD) waits READ_TIMEOUT_MS, through an AbortController the wrapper makes; the transport hands its signal to fetch.
// - A read that visits other sites or runs checks (the fact pack, the tools list, the live model list) has no limit: timeoutFor() gives null.
// - A write (any other method) has NO limit: aborting in the browser does not stop the laptop, so a cut-off save, reply or upload may still go through
//   while the page says it did not, and a second press can make it twice. A call may still name its own limit: { timeoutMs }, 0 = none.
// - A timeout and a dropped connection become an Error with a plain sentence and code 'timeout' / 'offline'. For a write the sentence says the change may
//   not have been saved. A page that leaves (the caller's own signal) stays an AbortError; a server answer (ApiError) passes through as it came.
// Pure at import: no window, no timer is started; the clock is looked up when a request is made.
import { STRINGS } from '../strings/en.js';

export const READ_TIMEOUT_MS = 15_000;

const E = STRINGS.errors;

// The reads that must not get the limit. Paths are matched without the query string.
const SLOW_READS = Object.freeze([/^\/api\/topics\/[^/]+\/factpack$/, /^\/api\/production\/tools$/, /^\/api\/ai\/models$/]);

const pathOf = (path) => String(path ?? '').split('?')[0];
const isRead = (method) => ['GET', 'HEAD'].includes(String(method ?? 'GET').toUpperCase());

/** Milliseconds this request may take, or null for no limit. `opts` = the 4th argument of api(): { raw, headers, timeoutMs, signal }. */
export function timeoutFor(method, path, opts = {}) {
  if (typeof opts?.timeoutMs === 'number') return opts.timeoutMs > 0 ? opts.timeoutMs : null;
  if (!isRead(method) || SLOW_READS.some((re) => re.test(pathOf(path)))) return null;
  return READ_TIMEOUT_MS;
}

const failure = (code, message) => Object.assign(new Error(message), { code, status: 0 });
// what Chrome, Firefox and Safari say when fetch cannot reach the app, or loses it while the answer arrives
const NETWORK_DOWN = /failed to fetch|networkerror|network error|load failed|fetch failed/i;
/** What a failed request throws: a lost connection becomes the plain sentence (for a write: it may not have been saved), anything else stays. */
const plainNetwork = (err, method) => (err instanceof TypeError && NETWORK_DOWN.test(err.message) ? failure('offline', isRead(method) ? E.offline : E.offlineWrite) : err);

/** The sentence for a failed load or save: a timeout or a dropped connection brings its own, else the page's own sentence. */
export function failText(err, pageSentence) {
  return err?.code === 'timeout' || err?.code === 'offline' ? err.message : pageSentence;
}

/**
 * v2's own request: the same call, headers, envelope and ApiError as the v1 helper (api() in public/js/lib.js), plus an abort signal, which the v1
 * helper cannot take and v1 stays as it is. test/v2-request.test.js holds the two to the same requests and answers.
 * deps: ApiError (the class of lib.js), csrf (the page's token, or a function that gives it), send (fetch, looked up on each call), words (optional: how a refusal's
 * sentence and hint are said on this page; the new look gives its place names), refused(err) (optional: hears each refusal of the server before the caller gets it).
 */
export function createTransport({ ApiError, csrf = '', send = (path, opts) => globalThis.fetch(path, opts), words = null, refused = () => {} }) {
  const said = (error) => (words && error ? { ...error, message: words(error.message), hint: words(error.hint) } : error);
  return async function transport(method, path, body = undefined, { raw = false, headers = {}, signal, keepalive = false } = {}) {
    const opts = { method, headers: { 'X-CSRF-Token': typeof csrf === 'function' ? csrf() : csrf, ...headers } };
    if (signal) opts.signal = signal;
    if (keepalive) opts.keepalive = true; // the browser finishes it even when the page closes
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
      if (signal?.aborted || err instanceof TypeError) throw err; // cut off while the answer was still arriving (a limit, a lost line): not a bad answer
      throw new ApiError({ message: `Unexpected response (${res.status})` }, res.status);
    }
    if (!json.ok) {
      const err = new ApiError(said(json.error), res.status);
      refused(err);
      throw err;
    }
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
      try { return await call(method, path, body, opts); } catch (err) { throw plainNetwork(err, method); }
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
      if (timedOut && err?.name === 'AbortError') throw failure('timeout', isRead(method) ? E.timeout : E.offlineWrite);
      throw plainNetwork(err, method);
    } finally {
      timers.clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  };
}
