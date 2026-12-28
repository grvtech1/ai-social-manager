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
      if (err?.status === 409) await ctx.reload(); // the script changed elsewhere: show the openings of now, the message stays
      if (ctx.alive) ctx.update({ hookBusy: false, hookError: plainError(err) });
      return;
    }
    await ctx.reload();
    if (ctx.alive) ctx.update({ hookBusy: false, hookMessage: said(answer) });
  }

  let asked = null; // the control that asked, so Keep can give it the focus back
  let seen = null; // the opening (and the script version) he pressed on: his Yes counts for that one, also when the page was read again meanwhile
  const ask = (step, from, what) => {
    asked = from;
    seen = what;
    ctx.focusSel = selector('data-hold', 'hk'); // the question, not a button: a second Enter neither saves nor drops his pick
    ctx.update({ hookStep: step, hookMessage: '', hookError: '' });
  };

  const saveChoice = (choice) => save(() => ctx.calls.chooseHook(ctx.id, choice), hookResult, selector('data-hook', choice.index));
  const saveUndo = (pickId, versionId) => save(() => ctx.calls.undo(ctx.id, pickId, versionId), (answer) => undoText({ ...answer, kind: 'hook' }));

  async function chooseHook(index) {
    const s = ctx.state;
    const hook = s?.hooks.find((h) => h.index === index && !h.chosen);
    if (!ctx.canWrite() || ctx.ui.hookBusy || !hook) return;
    const choice = { index, versionId: s.versionId, text: hook.text };
    if (needsOk(s, index)) { ask(index, selector('data-hook', index), choice); return; }
    await saveChoice(choice);
  }

  async function undoHook(pickId) {
    if (!ctx.canWrite() || ctx.ui.hookBusy) return;
    const { versionId } = ctx.state;
    if (hookUndoNeedsOk(ctx.state)) { ask('undo', selector('data-undo', pickId), { versionId }); return; }
    await saveUndo(pickId, versionId);
  }

  async function confirmHook() {
    const step = ctx.ui.hookStep;
    if (!ctx.canWrite() || step === null || ctx.ui.hookBusy) return;
    if (step === 'undo') { const pickId = ctx.state.hookPick?.undoId; if (pickId) await saveUndo(pickId, seen.versionId); else ctx.update({ hookStep: null }); return; }
    await saveChoice(seen);
  }

  const cancelHook = () => { if (ctx.canWrite()) { ctx.focusSel = asked; ctx.update({ hookStep: null }); } };

  return { chooseHook, undoHook, confirmHook, cancelHook };
}
