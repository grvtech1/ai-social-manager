// App v5 P1B (PR B5): the controller's hook actions. Another hook and the Undo of an AI hook pick are both a new version of the video
// (the OK is taken back, a render starts), so on an approved video each asks first with the same strip (ui.hookStep: the index, or 'undo').
import { plainError } from './script.api.js';
import { needsOk, hookUndoNeedsOk, hookResult } from './hooks.model.js';
import { undoText } from './undo.model.js';
import { selector } from './ctl.context.js';

export function hooksActions(ctx) {
  /** One save at a time: busy, the call, the hooks read again, then the answer in words (or the plain reason). */
  async function save(run, said, focus = null) {
    ctx.focusSel = focus; // the card is disabled while it saves: the hint waits for the redraw that enables it
    ctx.update({ hookBusy: true, hookStep: null, hookMessage: '', hookError: '' });
    let answer;
    try {
      answer = await run();
    } catch (err) {
      if (ctx.alive) ctx.update({ hookBusy: false, hookError: plainError(err) });
      return;
    }
    await ctx.reload();
    if (ctx.alive) ctx.update({ hookBusy: false, hookMessage: said(answer) });
  }

  let asked = null; // the control that asked, so Keep can give it the focus back
  const ask = (step, from) => {
    asked = from;
    ctx.focusSel = selector('data-hold', 'hk'); // the question, not a button: a second Enter neither saves nor drops his pick
    ctx.update({ hookStep: step, hookMessage: '', hookError: '' });
  };

  const saveChoice = (index) => save(() => ctx.calls.chooseHook(ctx.id, index), hookResult, selector('data-hook', index));
  const saveUndo = (pickId) => save(() => ctx.calls.undo(ctx.id, pickId), (answer) => undoText({ ...answer, kind: 'hook' }));

  async function chooseHook(index) {
    const s = ctx.state;
    if (!ctx.canWrite() || ctx.ui.hookBusy || !s.hooks.some((h) => h.index === index && !h.chosen)) return;
    if (needsOk(s, index)) { ask(index, selector('data-hook', index)); return; }
    await saveChoice(index);
  }

  async function undoHook(pickId) {
    if (!ctx.canWrite() || ctx.ui.hookBusy) return;
    if (hookUndoNeedsOk(ctx.state)) { ask('undo', selector('data-undo', pickId)); return; }
    await saveUndo(pickId);
  }

  async function confirmHook() {
    const step = ctx.ui.hookStep;
    if (!ctx.canWrite() || step === null || ctx.ui.hookBusy) return;
    if (step === 'undo') { const pickId = ctx.state.hookPick?.undoId; if (pickId) await saveUndo(pickId); else ctx.update({ hookStep: null }); return; }
    await saveChoice(step);
  }

  const cancelHook = () => { if (ctx.canWrite()) { ctx.focusSel = asked; ctx.update({ hookStep: null }); } };

  return { chooseHook, undoHook, confirmHook, cancelHook };
}
