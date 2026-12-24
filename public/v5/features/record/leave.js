// UI3 step 6: leaving the Record screen with a take that is not saved. The router asks this guard before it leaves (v2/core/leave-guard.js);
// closing or reloading the tab gets the browser's own question. Neither is silent.

/**
 * register = leaveGuard.set; count() = takes not saved; ask(n) -> Promise<boolean> (true = leave anyway); win = window.
 * Returns stop(): removes both.
 */
export function guardUnsaved({ register, count, ask, win }) {
  const unregister = register(() => {
    const n = count();
    if (n === 0) return true;
    return Promise.resolve().then(() => ask(n)).then((yes) => yes === true, () => false);
  });
  const onUnload = (ev) => {
    if (count() === 0) return;
    ev.preventDefault();
    ev.returnValue = '';
  };
  win.addEventListener('beforeunload', onUnload);
  return () => { unregister(); win.removeEventListener('beforeunload', onUnload); };
}
