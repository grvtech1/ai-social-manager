// UI3 step 4: the controller's hand edit of ONE line (ui.editLine, editText, editStep 'edit' | 'warn', editBusy, editError, editMessage).
// Nothing is sent before he says Yes to the question; Keep sends nothing. The server refuses first (src/web/api-line-edit.js): a failure is
// said in its plain words and the editor stays open with his words, so nothing he typed is lost.
import { lostReply } from '../../core/write-guard.js';
import { plainError } from './script.api.js';
import { selector } from './ctl.context.js';
import { canEditLine, checkWords, cleanWords, editResult, sameWords } from './line-edit.model.js';

const CLOSED = Object.freeze({ editLine: null, editText: '', editStep: 'edit', editError: '' });
const REREAD = new Set(['version_stale', 'needs_confirm']); // the screen is out of date: read the video again

export function lineEditActions(ctx) {
  const open = () => ctx.canWrite() && ctx.ui.editLine !== null && !ctx.ui.editBusy;
  /** The editor closes and the focus goes back to the line's Edit words button. */
  const close = (patch = {}) => {
    ctx.focusSel = selector('data-edit', ctx.ui.editLine);
    ctx.update({ ...CLOSED, ...patch });
  };

  function openEdit(lineId) {
    if (!ctx.canWrite() || ctx.ui.editBusy || !canEditLine(ctx.state, lineId)) return;
    ctx.focusSel = '#le-text';
    ctx.update({ editLine: lineId, editText: ctx.lineOf(lineId).narration, editStep: 'edit', editError: '', editMessage: '' });
  }

  const editInput = (text) => { if (ctx.ui.editLine !== null) ctx.ui = Object.freeze({ ...ctx.ui, editText: String(text) }); }; // no redraw: the caret stays where he types

  function saveEdit() {
    if (!open() || ctx.ui.editStep !== 'edit') return;
    const checked = checkWords(ctx.ui.editText);
    if (!checked.ok) { ctx.focusSel = '#le-text'; ctx.update({ editError: checked.error }); return; }
    if (sameWords(ctx.lineOf(ctx.ui.editLine), checked.words)) { close(); return; } // nothing to save
    ctx.focusSel = selector('data-hold', 'le'); // the question, not a button: a second Enter does not save
    ctx.update({ editStep: 'warn', editError: '' });
  }

  async function fail(err) {
    const code = err?.code;
    const message = plainError(err);
    if (code === 'needs_confirm') {
      await ctx.reload(); // the OK or a post came after the page loaded: ask again with what is true now
      if (ctx.alive) ctx.update({ editBusy: false, editStep: 'warn', editError: '' });
      return;
    }
    ctx.update({ editBusy: false, editStep: 'edit', editError: message });
    if (REREAD.has(code) || lostReply(err)) await ctx.reload();
  }

  async function confirmEdit() {
    if (!open() || ctx.ui.editStep !== 'warn') return;
    const lineId = ctx.ui.editLine;
    const { approved, scheduled } = ctx.state.approval;
    const body = { words: cleanWords(ctx.ui.editText), versionId: ctx.state.versionId, confirm: approved || scheduled };
    ctx.update({ editBusy: true, editError: '' });
    let answer;
    try {
      answer = await ctx.calls.lineEdit(ctx.id, lineId, body);
    } catch (err) {
      if (ctx.alive) await fail(err);
      return;
    }
    await ctx.reload();
    if (ctx.alive) close({ editBusy: false, editMessage: editResult(answer) });
  }

  const cancelEdit = () => { if (open()) close(); };

  return { openEdit, editInput, saveEdit, confirmEdit, cancelEdit };
}
