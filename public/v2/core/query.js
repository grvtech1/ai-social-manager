// R4-V2 P4-B3: query(key, fetcher, { ttl, signal }): the one way a v2 page asks for data.
// - The same key while a request is in flight shares ONE request (dedupe).
// - A good answer is kept for `ttl` ms; an error is never kept.
// - The default signal is the current route's: a hash change aborts the queries of the page being left. The shared request is aborted
//   only when EVERY caller has aborted, so one page leaving never cancels what another still waits for. { signal: null } opts out.
// Pure at import (no window, no timer); the window is looked up on first use. API: R4-P4-DATA-CORE-API.md.

const keyOf = (key) => (Array.isArray(key) ? JSON.stringify(key) : String(key));

function abortError(signal) {
  if (signal?.reason?.name === 'AbortError') return signal.reason;
  return new DOMException('The request was cancelled.', 'AbortError');
}

/** An isolated client (tests); the named exports below use the default one. `win: null` = no route binding. */
export function createQueryClient({ now = Date.now, win } = {}) {
  const cache = new Map(); // key -> { value, at, ttl }
  const flights = new Map(); // key -> { promise, controller, callers, settled }
  let route = new AbortController();
  let unbind = null;
  let triedBinding = false; // the first query binds the window by itself, once; after an explicit unbind it stays unbound

  function bindRouteAbort(target = win === undefined ? globalThis.window : win) {
    triedBinding = true;
    if (unbind) return unbind;
    if (!target?.addEventListener) return () => {};
    const onChange = () => { route.abort(); route = new AbortController(); };
    target.addEventListener('hashchange', onChange);
    unbind = () => { target.removeEventListener('hashchange', onChange); unbind = null; };
    return unbind;
  }

  function start(k, fetcher, ttl) {
    const flight = { controller: new AbortController(), callers: 0, settled: false, promise: null };
    let first;
    try { first = Promise.resolve(fetcher({ signal: flight.controller.signal })); } catch (err) { first = Promise.reject(err); }
    flight.promise = first.then(
      (value) => {
        flight.settled = true;
        if (flights.get(k) === flight) { flights.delete(k); if (ttl > 0) cache.set(k, { value, at: now(), ttl }); }
        return value;
      },
      (err) => {
        flight.settled = true;
        if (flights.get(k) === flight) flights.delete(k);
        throw err;
      },
    );
    flights.set(k, flight);
    return flight;
  }

  function join(k, flight, signal) {
    flight.callers += 1;
    return new Promise((resolve, reject) => {
      let over = false;
      const leave = () => { over = true; flight.callers -= 1; signal?.removeEventListener('abort', onAbort); };
      function onAbort() {
        if (over) return;
        leave();
        if (flight.callers === 0 && !flight.settled) {
          if (flights.get(k) === flight) flights.delete(k); // a doomed request must not be joined by the next caller
          flight.controller.abort(signal.reason);
        }
        reject(abortError(signal));
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      flight.promise.then((v) => { if (!over) { leave(); resolve(v); } }, (e) => { if (!over) { leave(); reject(e); } });
    });
  }

  function query(key, fetcher, { ttl = 0, signal } = {}) {
    if (!triedBinding) bindRouteAbort();
    const k = keyOf(key);
    const sig = signal === undefined ? route.signal : signal;
    if (sig?.aborted) return Promise.reject(abortError(sig));
    const hit = cache.get(k);
    if (hit && now() - hit.at < hit.ttl) return Promise.resolve(hit.value);
    return join(k, flights.get(k) ?? start(k, fetcher, ttl), sig);
  }

  /** Drops the kept answer and detaches a request in flight: the next call fetches fresh, the old one is not kept. */
  function invalidate(key) {
    const k = keyOf(key);
    cache.delete(k);
    flights.delete(k);
  }

  function invalidateAll() {
    cache.clear();
    flights.clear();
  }

  return Object.freeze({ query, invalidate, invalidateAll, routeSignal: () => route.signal, bindRouteAbort });
}

const client = createQueryClient();
export const { query, invalidate, invalidateAll, routeSignal, bindRouteAbort } = client;
