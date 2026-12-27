// UI3, "Other tries" of the voice: reads them once for each version of the video (nothing is drawn for a voice that keeps
// none), remembers his choices, and sends them all in one press. A new choice makes a new version and ends an OK without the
// server asking, so the screen reads the video again and asks first.
import { focusInPlace } from '../../core/focus-in-place.js';
import { fmt } from '../../strings/en.js';
import { TRIES as T } from '../../strings/en.make-files.js';
import { errorParts, plainError } from './make.api.js';
import { lineApi } from './line.api.js';
import { selectionsOf, triesOf } from './tries.model.js';

const EMPTY = Object.freeze({ data: null, open: false, picks: Object.freeze({}), ask: false, busy: false, error: '', fix: '', done: '' });

/** ctx = the Make screen's. */
export function createTries(ctx) {
  const calls = lineApi(ctx.api);
  let asked = null;
  const now = () => ctx.ui.tries ?? EMPTY;
  const set = (patch) => ctx.set({ tries: { ...now(), ...patch } });

  /** Called after every draw: reads the tries of a version not asked for yet. A read that fails shows nothing. */
  async function wanted() {
    const versionId = ctx.state?.versionId;
    if (!versionId || asked === versionId) return;
    asked = versionId;
    const answer = await calls.tries(ctx.id).catch(() => null);
    if (!ctx.alive() || asked !== versionId) return;
    const data = triesOf(answer);
    set({ data, picks: {}, ask: false, busy: false, error: '', fix: '' });
    ctx.draw();
  }
  const show = (open) => { set({ open, ask: false, error: '', fix: '', done: '' }); ctx.draw(); focusInPlace(ctx.$(`[data-tries="${open ? 'hide' : 'show'}"]`)); };
  const pick = (unitId, candidateId) => { set({ picks: { ...now().picks, [unitId]: candidateId }, ask: false, error: '', fix: '' }); ctx.draw(); };
  const keep = () => { set({ ask: false }); ctx.draw(); focusInPlace(ctx.$('[data-tries="use"]')); };

  async function use(yes = false) {
    const t = now();
    const selections = selectionsOf(t.data, t.picks);
    if (t.busy || !selections.length || !ctx.state.canWrite) return;
    const stop = (error) => { set({ busy: false, error, fix: '' }); ctx.draw(); };
    set({ busy: true, ask: false, error: '', fix: '' });
    ctx.draw();
    try {
      await ctx.refresh(); // an OK or a post made on the phone or in another tab meanwhile
    } catch (err) {
      if (ctx.alive()) stop(fmt(T.notRead, { why: plainError(err) }));
      return;
    }
    if (!ctx.alive()) return;
    if (ctx.state.versionId !== t.data.versionId) { stop(T.stale); return; }
    if (!yes && (ctx.state.approval.approved || ctx.state.approval.scheduled)) {
      set({ busy: false, ask: true });
      ctx.draw();
      focusInPlace(ctx.$('[data-tries="cancel"]')); // never the yes: a second Enter must not send
      return;
    }
    try {
      await calls.chooseTries(ctx.id, t.data.versionId, selections);
    } catch (err) {
      if (!ctx.alive()) return;
      const parts = errorParts(err);
      set({ busy: false, error: parts.message, fix: parts.fix });
      ctx.draw();
      return;
    }
    if (!ctx.alive()) return;
    set({ ...EMPTY, done: T.saved });
    ctx.refresher.wrote();
    ctx.poller.resume();
    await ctx.refreshAfterChange();
    ctx.draw();
    ctx.poller.kick();
  }
  return Object.freeze({ wanted, show, pick, keep, use });
}
