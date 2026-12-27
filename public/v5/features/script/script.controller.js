// App v5 P1B (PR B5): the Script screen's controller. It owns the loaded state and the screen's own `ui`, and every click and key ends
// in one of its methods. It calls only what is handed in (`load`, `calls`, `timers`, `go`), draws only through `redraw`, and knows no
// DOM: the route (script.route.js) turns events into these calls and the state into markup. Unit-tested with a fake world.
import { linesWithoutLook } from './lines.model.js';
import { makeHref } from './script.data.js';
import { createContext } from './ctl.context.js';
import { looksActions } from './ctl.looks.js';
import { hooksActions } from './ctl.hooks.js';
import { askActions } from './ctl.ask.js';
import { lineEditActions } from './ctl.line-edit.js';
import { versionActions } from './ctl.versions.js';
import { waysActions } from './ctl.ways.js';
import { tellActions } from './ctl.tell.js';
import { twoActions } from './ctl.two.js';
import { addLineActions } from './ctl.add-line.js';

const isBusy = (u) => u.lineBusy !== null || u.hookBusy || u.askBusy || u.stateBusy || u.planning || u.noteBusy || u.editBusy || u.old.busy !== '' || u.ways.busy || u.tell.busy || u.two.busy || Boolean(u.addLine?.busy);

export function createScriptController(deps) {
  const ctx = createContext(deps);
  const looks = looksActions(ctx);
  const hooks = hooksActions(ctx);
  const asks = askActions(ctx, looks);
  const tells = tellActions(ctx);
  /** New words in a line: "What was wrong?" at that place (null: his own words are back, nothing was wrong), and its look, which went with the old
   *  words, is planned again from the same picture (no AI does that). Not when he took the planned looks back himself. */
  const changed = (at) => {
    tells.offer(at);
    if (ctx.ui.undone) return undefined;
    ctx.planTried = false;
    return looks.maybePlan();
  };
  const edits = lineEditActions(ctx, changed);
  const versions = versionActions(ctx, () => changed('old'));
  const ways = waysActions(ctx, changed);
  const two = twoActions(ctx, looks, () => tells.offer('two'));
  const added = addLineActions(ctx, () => changed(null)); // nothing was wrong: only the new line's look is planned

  /** Undo has one button for every AI pick: the hook pick's id goes to the hook, the rest are look plans. */
  const undo = (pickId) => (pickId && pickId === ctx.state?.hookPick?.undoId ? hooks.undoHook(pickId) : looks.undoLooks(pickId));

  async function start() {
    if (!(await ctx.reload())) return;
    await looks.maybePlan();
    asks.watch(); // not awaited: it waits for a job that is still running
  }

  /** Reload on a screen whose first load failed starts the screen (the plan and the watch too); anywhere else it only reads again. */
  let starting = null; // a second click while the first start is on its way joins it instead of starting again
  const restart = () => { starting ??= start().finally(() => { starting = null; }); return starting; };
  const fix = (action) => (action === 'reload' && ctx.state === null ? restart() : asks.fix(action));

  /** Next: Make. Not while something is being saved or written: leaving then would lose the answer. */
  function next() {
    if (!ctx.canWrite() || isBusy(ctx.ui)) return;
    deps.go(makeHref(ctx.id));
  }

  return Object.freeze({
    get state() { return ctx.state; },
    get ui() { return ctx.ui; },
    get loadError() { return ctx.loadError; },
    /** The ui the views read: "Looks taken back" only while some line still has no look. */
    viewUi: () => ({ ...ctx.ui, undone: ctx.ui.undone && ctx.state !== null && linesWithoutLook(ctx.state) > 0 }),
    /**
     * The selector to focus after the next redraw, once. `usable(selector)` tells whether that control is drawn and enabled: a control
     * that is disabled while it saves keeps the hint for the redraw that enables it. With nothing busy the hint is dropped, never stale.
     */
    takeFocus: (usable = () => true) => {
      const sel = ctx.focusSel;
      if (!sel) return null;
      if (usable(sel)) { ctx.focusSel = null; return sel; }
      if (!isBusy(ctx.ui)) ctx.focusSel = null;
      return null;
    },
    start,
    reload: ctx.reload,
    stop: () => { ctx.alive = false; if (ctx.timer) deps.timers.clear(ctx.timer); },
    plan: looks.plan,
    openMenu: looks.openMenu,
    moveMenu: looks.moveMenu,
    closeMenu: looks.closeMenu,
    pickLook: looks.pickLook,
    undo,
    chooseHook: hooks.chooseHook,
    confirmHook: hooks.confirmHook,
    cancelHook: hooks.cancelHook,
    askInput: asks.askInput,
    askChip: asks.askChip,
    ask: asks.ask,
    askConfirm: asks.askConfirm,
    askCancel: asks.askCancel,
    openEdit: edits.openEdit,
    editInput: edits.editInput,
    saveEdit: edits.saveEdit,
    confirmEdit: edits.confirmEdit,
    cancelEdit: edits.cancelEdit,
    oldToggle: versions.toggle,
    oldAll: versions.showAll,
    oldLook: versions.look,
    oldClose: versions.close,
    oldAsk: versions.ask,
    oldKeep: versions.keep,
    oldConfirm: versions.confirm,
    waysOpen: ways.open,
    waysClose: ways.close,
    waysPick: ways.pick,
    waysType: ways.type,
    waysAsk: ways.ask,
    waysMore: ways.more,
    waysAgain: ways.again,
    waysTake: ways.take,
    waysKeep: ways.keep,
    waysConfirm: ways.confirm,
    waysUndo: ways.undo,
    tellType: tells.type,
    tellSay: tells.say,
    tellYes: tells.yes,
    tellUndo: tells.undo,
    tellLater: tells.later,
    tellClose: tells.close,
    tellFree: tells.free,
    twoOpen: two.open,
    twoClose: two.close,
    twoAsk: two.ask,
    twoMore: two.more,
    twoAgain: two.again,
    twoTake: two.take,
    twoKeep: two.keep,
    twoConfirm: two.confirm,
    twoNone: two.none,
    addOpen: added.open,
    addClose: added.close,
    addAgain: added.again,
    addType: added.type,
    addChoose: added.choose,
    addKeep: added.keep,
    addSave: added.save,
    fix,
    next,
  });
}
