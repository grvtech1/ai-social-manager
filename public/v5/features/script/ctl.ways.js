// UI3, Script screen: the controller's "Other ways" (ui.ways, ways.model.js WAYS_QUIET). The AIs are asked only on his press on the button that
// names them and the cost. Taking a way is the hand edit of that line (PUT lines/:lineId): it keeps the picture, and the server asks
// about an OK or a waiting post. The run itself stays undecided: a "none" would count against both AIs.
// Undo puts the old words back the same way (a version cannot be brought back while the app still makes the video for the new words).
import { lostReply } from '../../core/write-guard.js';
import { fmt } from '../../strings/en.js';
import { WAYS as W } from '../../strings/en.script-tries.js';
import { plainError } from './script.api.js';
import { selector } from './ctl.context.js';
import { compareFlow } from './compare.flow.js';
import { keepingEdit } from './edit-draft.js';
import { editResult, sameWords } from './line-edit.model.js';
import { askOf, fitsLine, mayAsk, mustAsk, waysOf, WAYS_QUIET } from './ways.model.js';

const PANEL = '[data-hold="waysp"]';
const QUESTION = '[data-hold="ways"]';
const sentence = (text) => `${text.replace(/[\s.!?]+$/, '')}.`; // the server's messages end with or without a full stop

/** changed(lineId): called when a line has new words (null: when it has its old ones again). */
export function waysActions(ctx, changed = () => {}) {
  const flow = compareFlow(ctx, 'ways');
  const ways = () => ctx.ui.ways;
  const set = (patch) => ctx.update({ ways: Object.freeze({ ...ways(), ...patch }) });
  const failed = (error, more = {}) => set({ busy: false, toEdit: '', error, ...more });
  const line = () => ctx.lineOf(ways().line);
  const query = (lineId) => ({ task: 'scene', contentId: ctx.id, target: lineId });

  function open(lineId) {
    const at = ctx.lineOf(lineId);
    if (!at || ways().busy || mayAsk(ctx.state, at) !== 'yes') return undefined;
    const asked = ways().line === lineId ? { pick: ways().pick, own: ways().own } : {}; // "Try again" keeps what he asked for
    ctx.focusSel = PANEL;
    return flow.open({ ...WAYS_QUIET, ...asked, done: ways().done, line: lineId }, query(lineId), (run) => fitsLine(run, ctx.lineOf(lineId) ?? at));
  }

  function close() {
    if (ways().busy || ways().line === null) return;
    flow.stop();
    ctx.focusSel = selector('data-ways-open', ways().line);
    ctx.update({ ways: Object.freeze({ ...WAYS_QUIET, done: ways().done }) }); // Undo of a way he took on another line stays
  }

  const pick = (key) => set({ pick: ways().pick === key ? '' : key, error: '' });
  const type = (text) => { ctx.ui = Object.freeze({ ...ctx.ui, ways: Object.freeze({ ...ways(), own: String(text) }) }); }; // no redraw: the caret stays where he types
  const more = () => { if (!ways().busy && ways().line !== null) { ctx.focusSel = PANEL; set({ phase: ways().plan?.canRun ? 'ready' : 'cannot', run: null, take: null, error: '' }); } };

  function ask() {
    if (ways().phase !== 'ready' || !ctx.canWrite()) return undefined;
    const asked = askOf(ways());
    if (!asked.ok) { set({ error: asked.error }); return undefined; }
    ctx.focusSel = PANEL;
    return flow.start({ ...query(ways().line), instructions: asked.text });
  }

  const wayOf = (label) => (line() && fitsLine(ways().run, line()) ? waysOf(ways().run, line()).find((w) => w.label === label && w.words) : null);

  /** Take a way: at once when nothing is lost by it, else the question first. */
  function take(label) {
    const way = wayOf(label);
    if (!way || ways().busy || !ctx.canWrite()) return undefined;
    if (!mustAsk(ctx.state, way)) return save(way);
    ctx.focusSel = QUESTION;
    set({ take: label, error: '' });
    return undefined;
  }

  function keep() {
    if (ways().busy || !ways().take) return;
    ctx.focusSel = selector('data-ways-take', ways().take);
    set({ take: null, error: '' });
  }

  const confirm = () => { const way = wayOf(ways().take); return way && !ways().busy ? save(way) : undefined; };

  function done(lineId, old, answer) {
    flow.stop();
    ctx.focusSel = '[data-ways="undo"]';
    const kept = Object.freeze({ line: lineId, old, taken: ctx.lineOf(lineId)?.narration ?? '', versionId: ctx.state.versionId, dropped: Boolean(answer?.dropped?.length), message: editResult(answer), undo: !answer?.unchanged });
    ctx.update({ ways: Object.freeze({ ...WAYS_QUIET, done: kept }), editMessage: '' });
    return kept.undo ? changed(lineId) : undefined;
  }

  async function save(way) {
    const { lineId, narration } = line();
    const { approved, scheduled } = ctx.state.approval;
    set({ busy: true, error: '', toEdit: '' });
    try {
      const { stop, toEdit = '', answer } = await keepingEdit(ctx, () => ctx.calls.lineEdit(ctx.id, lineId, { words: way.words, versionId: ctx.state.versionId, confirm: approved, confirmPosts: scheduled }));
      if (stop) { failed(stop, { toEdit, take: null }); return; }
      await ctx.reload();
      if (ctx.alive) await done(lineId, narration, answer);
    } catch (err) {
      if (!ctx.alive) return;
      await ctx.reload(); // an OK or a post that came meanwhile, a newer script, or a reply that got lost: what is true now
      if (!ctx.alive) return;
      if (lostReply(err) && line() && sameWords(line(), way.words)) { await done(lineId, narration, {}); return; }
      failed(plainError(err), { take: err?.code === 'needs_confirm' ? way.label : null });
    }
  }

  async function undo() {
    const last = ways().done;
    if (!last?.undo || ways().busy || !ctx.canWrite() || last.versionId !== ctx.state.versionId) return;
    set({ busy: true });
    ctx.focusSel = selector('data-ways-open', last.line);
    try {
      const { stop } = await keepingEdit(ctx, () => ctx.calls.lineEdit(ctx.id, last.line, { words: last.old, versionId: last.versionId, confirm: false, confirmPosts: false }));
      if (stop) { set({ busy: false, done: Object.freeze({ ...last, message: fmt(W.undoFailed, { why: sentence(stop) }) }) }); return; }
      await ctx.reload();
      set({ busy: false, done: Object.freeze({ ...last, versionId: ctx.state.versionId, undo: false, message: `${W.undone}${last.dropped ? W.undoneDropped : ''}` }) });
      await changed(null); // his own words again: nothing was wrong with them
    } catch (err) {
      await ctx.reload();
      const has = (text) => Boolean(ctx.lineOf(last.line)) && sameWords(ctx.lineOf(last.line), text);
      const back = lostReply(err) && has(last.old);
      set({ busy: false, done: Object.freeze({ ...last, versionId: ctx.state.versionId, undo: !back && has(last.taken), message: back ? W.undone : fmt(W.undoFailed, { why: sentence(plainError(err)) }) }) });
    }
  }

  return { open, close, pick, type, more, ask, again: () => open(ways().line), take, keep, confirm, undo };
}
