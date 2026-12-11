// App v5 P1B (PR B5): the controller's look actions: plan, the tag menu, a look pick and Undo of the AI's looks.
// Rules: the phone changes nothing; one look is saved at a time; a pick shows at once and is put back when the save fails;
// the plan runs once per script (and from the visible Plan looks again button), never in a loop.
import { plainError } from './script.api.js';
import { lineFromAnswer } from './script.data.js';
import { menuLooks, stepLook, setLookOptimistic, withLine } from './lines.model.js';
import { undoText } from './undo.model.js';
import { selector } from './ctl.context.js';

const without = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));

export function looksActions(ctx) {
  const keysOf = () => menuLooks(ctx.state).map((m) => m.key);

  async function plan() {
    if (!ctx.canWrite() || ctx.ui.planning) return;
    ctx.planTried = true;
    ctx.update({ planning: true, noteError: '', noteMessage: '', undone: false });
    try {
      await ctx.calls.plan(ctx.id);
    } catch (err) {
      if (ctx.alive) ctx.update({ planning: false, noteError: plainError(err) });
      return;
    }
    await ctx.reload();
    if (ctx.alive) ctx.update({ planning: false });
  }

  /** Once when the script opens (or a new script is written): only a ready script with a line that has no look. */
  function maybePlan() {
    const s = ctx.state;
    if (ctx.planTried || !s || s.script.state !== 'ready' || !s.canWrite || s.lines.length === 0 || s.unplanned === 0) return Promise.resolve();
    return plan();
  }

  /** focus: false when he clicked somewhere else (the focus is already where he put it). */
  function closeMenu({ focus = true } = {}) {
    const lineId = ctx.ui.menu?.lineId;
    ctx.focusSel = focus && lineId ? selector('data-tag', lineId) : null;
    ctx.update({ menu: null });
  }

  function openMenu(lineId) {
    if (!ctx.canWrite() || ctx.ui.lineBusy !== null) return;
    const line = ctx.lineOf(lineId);
    if (!line) return;
    if (ctx.ui.menu?.lineId === lineId) { closeMenu(); return; }
    const keys = keysOf();
    const active = keys.includes(line.look) ? line.look : keys[0];
    ctx.focusSel = selector('data-pick', active);
    ctx.update({ menu: { lineId, active } });
  }

  function moveMenu(delta) {
    const menu = ctx.ui.menu;
    if (!menu) return;
    const active = stepLook(keysOf(), menu.active, delta);
    ctx.focusSel = selector('data-pick', active);
    ctx.update({ menu: { ...menu, active } });
  }

  async function pickLook(lineId, look) {
    const before = ctx.lineOf(lineId);
    if (!ctx.canWrite() || !before || ctx.ui.lineBusy !== null) return;
    const next = setLookOptimistic(ctx.state, lineId, look);
    if (next === ctx.state) { if (ctx.ui.menu) closeMenu(); return; } // the look already there, or one the catalog does not have
    ctx.state = next;
    ctx.focusSel = selector('data-tag', lineId);
    ctx.update({ menu: null, lineBusy: lineId, lineErrors: without(ctx.ui.lineErrors, lineId) });
    try {
      const answer = await ctx.calls.setLook(ctx.id, lineId, look, before.rev);
      if (!ctx.alive) return;
      const server = lineFromAnswer(answer);
      if (server) ctx.state = withLine(ctx.state, server);
      else await ctx.reload();
      ctx.update({ lineBusy: null });
    } catch (err) {
      if (!ctx.alive) return;
      ctx.state = withLine(ctx.state, before);
      ctx.update({ lineBusy: null, lineErrors: { ...ctx.ui.lineErrors, [lineId]: plainError(err) } });
      if (err?.status === 409) await ctx.reload(); // another window changed the line: read the lines again, the message stays
    }
  }

  const pickActive = () => (ctx.ui.menu ? pickLook(ctx.ui.menu.lineId, ctx.ui.menu.active) : Promise.resolve());

  /** Undo of the AI's look plan: his own picks stay, the answer says how many. The plan does not run again by itself. */
  async function undoLooks(pickId) {
    if (!ctx.canWrite() || ctx.ui.noteBusy) return;
    ctx.update({ noteBusy: true, noteError: '', noteMessage: '' });
    let answer;
    try {
      answer = await ctx.calls.undo(ctx.id, pickId);
    } catch (err) {
      if (ctx.alive) ctx.update({ noteBusy: false, noteError: plainError(err) });
      return;
    }
    await ctx.reload();
    if (ctx.alive) ctx.update({ noteBusy: false, undone: true, noteMessage: undoText({ ...answer, kind: 'look' }) });
  }

  return { plan, maybePlan, openMenu, moveMenu, closeMenu, pickLook, pickActive, undoLooks };
}
