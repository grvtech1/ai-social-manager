// App v5 P1B (PR B5): the controller's ask box and state fixes. Both write a NEW script (regenerate: a new version, the OK is taken
// back), so both ask first; then the job is watched every pollMs for at most maxPolls rounds (the way the other pollers do), the new
// script is read, and its lines are planned (once). The ask box is not the editor chat: that one only moves layouts and pages.
import { STRINGS } from '../../strings/en.js';
import { plainError } from './script.api.js';
import { checkAsk, ASK_CHIPS } from './ask.model.js';
import { selector } from './ctl.context.js';

const stillWriting = STRINGS.script.ask.stillWriting;

export function askActions(ctx, looks) {
  let asked = null; // the button that asked, so Keep can give it the focus back
  /** Resolves 'done' when the job is no longer running, 'timeout' after maxPolls rounds, 'stopped' when the screen closed. */
  const waitForJob = () => new Promise((resolve) => {
    const round = (n) => {
      ctx.timer = ctx.timers.set(async () => {
        if (!ctx.alive) { resolve('stopped'); return; }
        try {
          const answer = await ctx.calls.looks(ctx.id);
          if (answer?.script?.state !== 'writing') { resolve('done'); return; }
        } catch { /* one look failed: the next round tries again */ }
        if (!ctx.alive) resolve('stopped'); // the screen closed while the look was on its way: no more rounds
        else if (n + 1 >= ctx.maxPolls) resolve('timeout');
        else round(n + 1);
      }, ctx.pollMs);
    };
    round(0);
  });

  /** After a job: read the new script, and plan its lines once. Returns false when it ended without a new script. */
  async function finishJob(outcome, errorKey) {
    if (outcome === 'stopped' || !ctx.alive) return;
    const read = await ctx.reload(); // after the wait too: the screen must not stay on what it saw before it
    if (!ctx.alive) return;
    if (outcome === 'timeout' && (!read || ctx.state?.script.state === 'writing')) {
      ctx.update({ askBusy: false, stateBusy: false, stillWriting: true, stateError: stillWriting });
      return;
    }
    if (errorKey === 'askError') ctx.focusSel = '#ask-text'; // the box was disabled while it wrote: the hint waits for the redraw that enables it
    await adopt();
  }

  /** The new script is loaded: free the boxes, forget the old words and plan its lines once. */
  async function adopt() {
    ctx.planTried = false;
    ctx.update({ askBusy: false, stateBusy: false, stillWriting: false, stateError: '', askText: '', askStep: 'edit', fixStep: null, undone: false, noteMessage: '', noteError: '' });
    await looks.maybePlan();
  }

  /** who: 'ask' (the box under the lines) or 'fix' (the state panel's button). instructions: his words, or none. */
  async function rewrite(instructions, who) {
    const busy = who === 'ask' ? 'askBusy' : 'stateBusy';
    const errorKey = who === 'ask' ? 'askError' : 'stateError';
    ctx.update({ [busy]: true, [errorKey]: '', askStep: 'edit', fixStep: null });
    try {
      await ctx.calls.regenerate(ctx.id, instructions);
    } catch (err) {
      if (ctx.alive && who === 'ask') ctx.focusSel = '#ask-text';
      if (ctx.alive) ctx.update({ [busy]: false, [errorKey]: plainError(err) });
      return;
    }
    await finishJob(await waitForJob(), errorKey);
  }

  /** A screen opened while the script is being written: watch the job, then show the script. */
  async function watch() {
    if (ctx.state?.script.state !== 'writing') return;
    await finishJob(await waitForJob(), 'stateError');
  }

  const askInput = (text) => { ctx.ui = Object.freeze({ ...ctx.ui, askText: String(text) }); }; // no redraw: the caret stays where he types
  const askChip = (i) => {
    const chip = ASK_CHIPS[i];
    if (!chip || !ctx.canWrite() || ctx.ui.askBusy) return;
    ctx.focusSel = '#ask-text';
    ctx.update({ askText: chip.text, askError: '', askStep: 'edit' });
  };

  function ask() {
    if (!ctx.canWrite() || ctx.ui.askBusy || ctx.ui.stillWriting) return;
    const checked = checkAsk(ctx.ui.askText);
    if (!checked.ok) { ctx.update({ askError: checked.error, askStep: 'edit' }); return; }
    asked = selector('data-act', 'ask');
    ctx.focusSel = selector('data-ask', 'cancel'); // never the yes: a second Enter must not write
    ctx.update({ askError: '', askStep: 'warn' });
  }

  /** Confirm of either strip: the ask box's, or the state panel's (Write the script, Try again). */
  async function askConfirm() {
    if (!ctx.canWrite() || ctx.ui.stillWriting) return;
    if (ctx.ui.askStep === 'warn' && !ctx.ui.askBusy) {
      const checked = checkAsk(ctx.ui.askText); // the words are checked again: the box may have been emptied since Send
      if (!checked.ok) { ctx.update({ askError: checked.error, askStep: 'edit' }); return; }
      await rewrite(checked.text, 'ask');
    } else if (ctx.ui.fixStep === 'warn' && !ctx.ui.stateBusy) await rewrite(undefined, 'fix');
  }

  const askCancel = () => { if (ctx.canWrite()) { ctx.focusSel = asked; ctx.update({ askStep: 'edit', fixStep: null }); } };

  /** Reload: reads the script again; after a wait that ran out, the box is freed only when the server no longer says "writing". */
  async function reloadScript() {
    const read = await ctx.reload();
    if (!read || !ctx.alive || !ctx.ui.stillWriting) return;
    if (ctx.state?.script.state === 'writing') return; // still being written: the message stays
    await adopt(); // the job is done while he waited: the same as a job that finished in time
  }

  /** The state panel's button: write, retry (a new script), or reload. A script that exists, or an OK, means the strip first. */
  async function fix(action) {
    if (action === 'reload') { await reloadScript(); return; }
    if (!ctx.canWrite() || ctx.ui.stateBusy || ctx.ui.stillWriting || (action !== 'write' && action !== 'retry')) return;
    const s = ctx.state;
    if (s.script.state === 'ready' || s.approval.approved) { asked = selector('data-act', action); ctx.focusSel = selector('data-ask', 'cancel'); ctx.update({ fixStep: 'warn', stateError: '' }); return; }
    await rewrite(undefined, 'fix');
  }

  return { watch, askInput, askChip, ask, askConfirm, askCancel, fix };
}
