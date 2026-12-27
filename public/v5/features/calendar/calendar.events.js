// App v5 Calendar: the page's listeners on the shared view. The view outlives the page (the router reuses it), so every listener is tied to the
// page's AbortController: leaving aborts them all, and a handler that was already queued checks `alive()` first.

/** handlers = { click, submit, keydown, input }: each (ev) => void. */
export function listen(target, handlers, { signal, alive, capture = false }) { // capture: for events that do not bubble (error)
  for (const [type, handler] of Object.entries(handlers)) {
    target.addEventListener(type, (ev) => { if (alive()) handler(ev); }, { signal, capture });
  }
}
