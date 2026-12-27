// App v5 P1B (PR B5): the Script screen controller's shared context: the loaded state, the screen's own `ui`, and the few helpers the
// action modules (ctl.looks.js, ctl.hooks.js, ctl.ask.js) share. No DOM, no fetch: the calls, the load and the timers are handed in.
import { fromLooks } from './script.data.js';
import { plainError } from './script.api.js';
import { OLD_QUIET } from './versions.model.js';
import { WAYS_QUIET } from './ways.model.js';
import { TELL_QUIET } from './tell.model.js';
import { TWO_QUIET } from './two.model.js';

/** Everything the views read from `ui` (script.view.js), with its quiet value. */
export const DEFAULT_UI = Object.freeze({
  menu: null, lineErrors: Object.freeze({}), lineBusy: null,
  planning: false, undone: false, noteBusy: false, noteMessage: '', noteError: '',
  hookStep: null, hookBusy: false, hookMessage: '', hookError: '',
  askText: '', askStep: 'edit', askBusy: false, askError: '',
  stateBusy: false, stateError: '', fixStep: null, stillWriting: false,
  editLine: null, editVersion: null, editText: '', editStep: 'edit', editBusy: false, editError: '', editMessage: '',
  old: OLD_QUIET, ways: WAYS_QUIET, tell: TELL_QUIET, two: TWO_QUIET, addLine: null, addMessage: '',
});

/** A CSS attribute selector for a focus hint; null when the value is not a plain id. */
export const selector = (attr, value) => (/^[\w-]{1,40}$/.test(String(value)) ? `[${attr}="${value}"]` : null);

export function createContext({ id, load, calls, redraw, timers, go, pollMs, maxPolls, drafts = null }) {
  const ctx = { id, calls, drafts, timers, go, pollMs, maxPolls, state: null, ui: DEFAULT_UI, loadError: '', alive: true, planTried: false, focusSel: null, timer: null };
  ctx.draw = () => { if (ctx.alive) redraw(); };
  /** A new `ui` (never edited in place), then a redraw. */
  ctx.update = (patch) => { ctx.ui = Object.freeze({ ...ctx.ui, ...patch }); ctx.draw(); };
  ctx.canWrite = () => Boolean(ctx.state?.canWrite);
  ctx.lineOf = (lineId) => ctx.state?.lines.find((l) => l.lineId === lineId) ?? null;
  /** Reads the looks and the video page again. false when it could not (the old state stays; loadError says why). A video page that did not answer: the one read before stays. */
  ctx.reload = async () => {
    try {
      const got = await load();
      if (!ctx.alive) return false;
      ctx.state = fromLooks(got.looks, { approved: got.approved, scheduled: got.scheduled, video: got.video ?? ctx.state?.video ?? null });
      ctx.loadError = '';
      ctx.draw();
      return true;
    } catch (err) {
      if (!ctx.alive) return false;
      ctx.loadError = plainError(err, { read: true });
      ctx.draw();
      return false;
    }
  };
  return ctx;
}
