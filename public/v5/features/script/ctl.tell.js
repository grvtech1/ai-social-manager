// UI3, Script screen: the controller's "What was wrong?" (ui.tell, tell.model.js TELL_QUIET). It is offered after he changed something here himself
// (a line by hand, another way of it, an older version brought back, none of two new scripts), never after a "no" to a video: that reason is kept
// already. An answer takes two calls, the feedback and then its subject; when the second fails only that one is sent again.
import { lostReply } from '../../core/write-guard.js';
import { TELL as T } from '../../strings/en.script-tries.js';
import { fmt } from '../../strings/en.js';
import { plainError } from './script.api.js';
import { keptWords, notRemembered, rememberedText, rulesOf, TELL_QUIET, withRule } from './tell.model.js';

const SLIP = '[data-hold="tell"]';
/** What went wrong, in his words. A reply that got lost says only that: it may have gone through, so it is never called a no. */
const said = (say, err) => (lostReply(err) ? plainError(err) : say(plainError(err)));

export function tellActions(ctx) {
  const tell = () => ctx.ui.tell;
  const set = (patch) => ctx.update({ tell: Object.freeze({ ...tell(), ...patch }) });
  const idle = () => tell().at !== null && !tell().busy;

  /** Offers the slip at the place he changed. The focus stays where it is; after "Not now" it does not come back on this visit. Words he began to write go along. */
  const offer = (at) => {
    if (!ctx.alive || tell().off || tell().busy) return;
    const { fid, own } = tell();
    set({ ...TELL_QUIET, at, ...(at !== null && fid === null && own.trim() ? { free: true, own } : {}) });
  };

  const type = (text) => { ctx.ui = Object.freeze({ ...ctx.ui, tell: Object.freeze({ ...tell(), own: String(text) }) }); }; // no redraw: the caret stays where he types

  /** The free line opens under the answers, or folds away again (what he typed stays). */
  const free = () => { if (idle() && tell().step === 'ask') { ctx.focusSel = tell().free ? '[data-tell="free"]' : '#tell-own'; set({ free: !tell().free, error: '' }); } };

  /** One of the five answers (tag), or only his own words (tag ''). */
  async function say(tag = '') {
    if (!idle() || tell().step === 'rules') return;
    const own = tell().own.trim();
    if (!tag && !own) { set({ error: T.empty }); return; }
    set({ busy: true, error: '' });
    try {
      const first = tag && tell().fid ? null : await ctx.calls.feedback(ctx.id, { rating: 'down', ...(own ? { text: own } : {}) });
      const fid = first?.feedback.id ?? tell().fid;
      set({ fid });
      if (!tag && first.ask) { ctx.focusSel = SLIP; set({ busy: false, step: 'sort' }); return; }
      const { suggestions } = tag ? await ctx.calls.feedbackPick(fid, tag) : first;
      const known = suggestions?.length ? await ctx.calls.rules().catch(() => null) : null;
      ctx.focusSel = SLIP;
      set({ busy: false, step: 'rules', kept: keptWords(tag, own), rules: rulesOf(suggestions, known) });
    } catch (err) {
      set({ busy: false, error: said((why) => fmt(T.failed, { why }), err) });
    }
  }

  async function yes(at) {
    const rule = tell().rules[at];
    if (!idle() || rule?.state !== 'open') return;
    set({ busy: true });
    try {
      const { rule: kept } = await ctx.calls.ruleYes(rule.key);
      ctx.focusSel = `[data-tell-undo="${at}"]`;
      set({ busy: false, rules: withRule(tell().rules, at, { state: 'yes', message: rememberedText(kept) }) });
    } catch (err) {
      set({ busy: false, rules: withRule(tell().rules, at, { message: said(notRemembered, err) }) });
    }
  }

  async function undo(at) {
    const rule = tell().rules[at];
    if (!idle() || rule?.state !== 'yes') return;
    set({ busy: true });
    try {
      await ctx.calls.ruleUndo(rule.key);
      ctx.focusSel = SLIP;
      set({ busy: false, rules: withRule(tell().rules, at, { state: 'no', message: T.undone }) });
    } catch (err) {
      set({ busy: false, rules: withRule(tell().rules, at, { message: said((why) => fmt(T.undoFailed, { why }), err) }) });
    }
  }

  const close = (off) => { if (idle()) ctx.update({ tell: Object.freeze({ ...TELL_QUIET, off }) }); };

  return { offer, type, free, say, yes, undo, later: () => close(true), close: () => close(false) };
}
