// The two questions of the Edit screen, each a native dialog: Reset (it takes the draft's changes and its undo history)
// and leaving with a change that is not saved. Also the page of a saved draft the server cannot read, whose one way on
// is the same Reset. Browser only.
import { STRINGS, fmt } from '../../strings/en.js';
import { WRITE } from '../../strings/en.write.js';
import { lostReply } from '../../core/write-guard.js';
import { askLeave } from '../calendar/draft.js';
import { LEAVE_WAIT_MS } from './edit.queue.js';
import { leaveDialogView } from './leave-dialog.view.js';
import { resetDialogView } from './reset-dialog.view.js';
import { unreadablePageView } from './edit.view.js';

const E = STRINGS.edit;

/**
 * ui(), set(patch): the screen's own state; rev(): the draft's revision; page(markup): the whole page is this now;
 * into, select, here, run, apply, load, drawBands, sensibleFocus, allow, why: the route's; lost(): changes not saved for
 * good; unsaved(): those and the ones on their way; flush(): sends what waits; settled(): the queue's turn has come.
 */
export function createQuestions({ calls, id, ui, set, rev, page, into, select, here, run, apply, load, drawBands, sensibleFocus, allow, why, lost, unsaved, flush, settled }) {
  // A question is drawn only when it opens or closes (drawing the page again would close it).
  const drawDialog = () => {
    into('#e-dialog', ui().leaveAsk ? leaveDialogView() : ui().resetAsk ? resetDialogView() : '');
    const box = select('#e-leave-dialog') ?? select('#e-reset-dialog');
    if (box && !box.open) box.showModal?.();
  };
  // A saved draft the server cannot read: the page offers Reset (behind the same question) instead of a dead end.
  const drawDamaged = () => page(unreadablePageView({ busy: ui().resetBusy, error: ui().damagedError, reloadOnly: Boolean(ui().damaged?.reset) }));

  // Reset takes away the draft's changes and its undo history, so it asks first (a native dialog that names the loss). Cancel is the default and sends nothing.
  const askReset = () => { if (ui().resetBusy) return; set({ resetAsk: true }); drawDialog(); };
  const stayReset = () => { set({ resetAsk: false }); drawDialog(); select('[data-reset]')?.focus(); };
  // The answer is yes. resetBusy is cleared inside the task, so the redraw after it (done or failed) gives the button back.
  const reset = () => {
    if (ui().resetBusy) return;
    set({ resetAsk: false, resetBusy: true }); drawDialog();
    if (ui().damaged) return resetDamaged();
    drawBands();
    return run(async () => {
      try { apply(await calls.reset(id, rev())); set({ staleWords: false, offer: null, fails: [], unsure: false }); } finally { set({ resetBusy: false }); }
    }, { retry: false, head: true }).finally(() => { if (here()) sensibleFocus(); }); // the yes button and the Reset band are gone
  };
  // The draft cannot be read, so there is no screen yet: reset it with the revision the server named, then open the edit. `damaged` is cleared only once
  // the edit has opened. When the reset worked but the opening failed, the page offers Reload (never a second Reset: the old rev is gone).
  async function resetDamaged() {
    set({ damagedError: '' }); drawDamaged();
    try {
      if (!ui().damaged.reset) { await calls.reset(id, ui().damaged.rev); set({ damaged: { ...ui().damaged, reset: true } }); }
      await load();
      set({ damaged: null, resetBusy: false });
      if (here()) sensibleFocus();
    } catch (err) {
      if (!here()) return;
      set({ resetBusy: false, damagedError: lostReply(err) ? WRITE.unknown : fmt(E.failed, { why: why(err) }) });
      drawDamaged();
    }
  }
  const reloadDamaged = () => { if (ui().resetBusy || !ui().damaged) return; set({ resetBusy: true }); return resetDamaged(); };

  // The question when he leaves with a change not saved (the router's leave guard asks it). Stay keeps the page; Leave anyway goes, and what was queued is still sent.
  const asker = askLeave();
  // A save that is only on its way is waited for first: when it lands within LEAVE_WAIT_MS there is nothing to ask.
  const mayLeave = async () => {
    flush();
    if (lost() === 0) await Promise.race([settled(), new Promise((done) => { setTimeout(done, LEAVE_WAIT_MS); })]);
    if (!here() || unsaved() === 0) return true;
    set({ leaveAsk: true, resetAsk: false });
    drawDialog();
    return asker.ask('leave');
  };
  const answerLeave = (yes) => { asker.answer(yes); set({ leaveAsk: false }); if (here()) drawDialog(); };

  return Object.freeze({
    drawDamaged, mayLeave,
    /** The page is gone: nobody answers any more. */
    end: () => asker.answer(false),
    /** A press on one of the buttons above (d = its dataset). */
    click(d) {
      if ('reset' in d) askReset();
      else if (d.resetDo === 'cancel') stayReset();
      else if (d.resetDo === 'go') { if (allow('reset')) reset(); }
      else if ('reload' in d) { if (allow('reload')) reloadDamaged(); }
      else if ('leaveDo' in d) answerLeave(d.leaveDo === 'go');
      else return false;
      return true;
    },
    // Esc closes a modal dialog by itself; the question is answered "Cancel" instead, so the page and the dialog agree (as on the Record screen).
    cancel(ev) {
      if (ev.target.id === 'e-reset-dialog') { ev.preventDefault(); stayReset(); }
      if (ev.target.id === 'e-leave-dialog') { ev.preventDefault(); answerLeave(false); }
    },
  });
}
