// App v5 P1B (PR B5): the Script screen's controller. It owns the loaded state and the screen's own `ui`, and every click and key ends
// in one of its methods. It calls only what is handed in (`load`, `calls`, `timers`, `go`), draws only through `redraw`, and knows no
// DOM: the route (script.route.js) turns events into these calls and the state into markup. Unit-tested with a fake world.
import { linesWithoutLook } from './lines.model.js';
import { createContext } from './ctl.context.js';
import { looksActions } from './ctl.looks.js';
import { hooksActions } from './ctl.hooks.js';

export function createScriptController(deps) {
  const ctx = createContext(deps);
  const looks = looksActions(ctx);
  const hooks = hooksActions(ctx);

  /** Undo has one button for every AI pick: the hook pick's id goes to the hook, the rest are look plans. */
  const undo = (pickId) => (pickId && pickId === ctx.state?.hookPick?.undoId ? hooks.undoHook(pickId) : looks.undoLooks(pickId));

  async function start() {
    if (!(await ctx.reload())) return;
    await looks.maybePlan();
  }

  return Object.freeze({
    get state() { return ctx.state; },
    get ui() { return ctx.ui; },
    get loadError() { return ctx.loadError; },
    /** The ui the views read: "Looks taken back" only while some line still has no look. */
    viewUi: () => ({ ...ctx.ui, undone: ctx.ui.undone && ctx.state !== null && linesWithoutLook(ctx.state) > 0 }),
    /** The selector to focus after the next redraw (once). */
    takeFocus: () => { const sel = ctx.focusSel; ctx.focusSel = null; return sel; },
    start,
    reload: ctx.reload,
    stop: () => { ctx.alive = false; if (ctx.timer) deps.timers.clear(ctx.timer); },
    plan: looks.plan,
    openMenu: looks.openMenu,
    moveMenu: looks.moveMenu,
    closeMenu: looks.closeMenu,
    pickLook: looks.pickLook,
    pickActive: looks.pickActive,
    undo,
    chooseHook: hooks.chooseHook,
    confirmHook: hooks.confirmHook,
    cancelHook: hooks.cancelHook,
  });
}
