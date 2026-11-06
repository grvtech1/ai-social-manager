// The leave guard: a page that must not be thrown away silently (Settings with unsaved changes) registers ONE function here, and the router
// asks it on every change of address BEFORE it destroys or replaces the page (core/router.js). Why not a hashchange listener on window: the
// router's own listener is on the same target, and listeners on one target run in the order they were added, whatever "capture" says, so a
// page cannot reliably run before the router. A veto at the router cannot be out-run.
//
//   guard({ from, to }) -> true | false | Promise<boolean>
//     true  : nothing to lose, go on (answer at once: the router then does nothing else)
//     false : stay, with no question
//     a promise: the page is asking him; the router puts the old address back, waits, and goes to `to` only on true
//   A guard that throws or rejects counts as "stay": nothing is lost.
//
// Pure at import: no window, no document. Pages use the shared `leaveGuard`; tests make their own with createLeaveRegistry().

export function createLeaveRegistry() {
  let current = null;
  return {
    /** Registers `fn`; returns a function that removes it, but only if it is still the registered one (a late destroy() cannot remove a newer page's guard). */
    set(fn) {
      current = typeof fn === 'function' ? fn : null;
      const mine = current;
      return () => { if (current === mine) current = null; };
    },
    get: () => current,
    clear() { current = null; },
  };
}

/** The one registry of the app: pages register here, the router reads it. */
export const leaveGuard = createLeaveRegistry();
export const setLeaveGuard = leaveGuard.set;
