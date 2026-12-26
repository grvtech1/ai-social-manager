// UI3, Script screen: the controller's "Two new scripts" (ui.two, two.model.js TWO_QUIET). The AIs are asked only on his press on the button under who they
// are and what it costs. A pick makes a new version with that script (POST /api/ai/compare/:runId/pick), which takes the OK and a waiting post with it,
// and the server does not ask about that: so it is asked here, and the video is read again after his Yes. "None of these" is his verdict on both.
import { lostReply } from '../../core/write-guard.js';
import { OLD as O, TWO as T } from '../../strings/en.script-tries.js';
import { plainError } from './script.api.js';
import { selector } from './ctl.context.js';
import { compareFlow } from './compare.flow.js';
import { keepingEdit } from './edit-draft.js';
import { mayCompare, twoResult, TWO_QUIET } from './two.model.js';
import { questionIsOld } from './versions.model.js';
import { WAYS_QUIET } from './ways.model.js';

const PANEL = '[data-hold="twop"]';
const OPENER = '[data-two="open"]';

/** none(): called when he wanted neither of the new scripts. */
export function twoActions(ctx, looks, none = () => {}) {
  const flow = compareFlow(ctx, 'two');
  const two = () => ctx.ui.two;
  const set = (patch) => ctx.update({ two: Object.freeze({ ...two(), ...patch }) });
  const query = Object.freeze({ task: 'script', contentId: ctx.id });
  const nowAsked = () => Object.freeze({ versionId: ctx.state.versionId, approval: ctx.state.approval });
  const free = () => ctx.state !== null && !two().busy && mayCompare(ctx.state);

  function open() {
    if (!free()) return undefined;
    ctx.focusSel = PANEL;
    return flow.open(TWO_QUIET, query, () => true);
  }

  function close() {
    if (two().busy) return;
    flow.stop();
    ctx.focusSel = OPENER;
    ctx.update({ two: TWO_QUIET });
  }

  function ask() {
    if (!free() || two().phase !== 'ready') return undefined;
    ctx.focusSel = PANEL;
    return flow.start(query);
  }

  const more = () => { if (free()) { ctx.focusSel = PANEL; set({ phase: two().plan?.canRun ? 'ready' : 'cannot', run: null, take: null, error: '' }); } };

  function take(label) {
    if (!free() || !two().run?.entries.some((e) => e.label === label && e.outcome === 'ok')) return;
    ctx.focusSel = '[data-hold="two"]';
    set({ take: label, asked: nowAsked(), error: '', toEdit: '' });
  }

  function keep() {
    if (two().busy || !two().take) return;
    ctx.focusSel = selector('data-two-take', two().take);
    set({ take: null, asked: null, error: '', toEdit: '' });
  }

  /** The new script is in use: what stood on the old lines goes, and its lines get their looks, as after any new script. */
  async function adopt(answer, { run, take: label, asked }) {
    flow.stop();
    await ctx.reload();
    if (!ctx.alive) return;
    ctx.focusSel = OPENER;
    ctx.planTried = false;
    ctx.update({ two: Object.freeze({ ...TWO_QUIET, message: twoResult({ run, label, answer, asked }) }), ways: WAYS_QUIET, editMessage: '', hookMessage: '', noteMessage: '', undone: false });
    await looks.maybePlan();
  }

  /** A reply that got lost: the run itself says whether his pick arrived. */
  const arrived = async (runId, label) => {
    const run = await ctx.calls.compareRun(runId).catch(() => null);
    return run?.status === 'decided' && (run.pickedLabel ?? null) === label;
  };

  async function confirm() {
    const asked = two();
    if (!free() || !asked.take) return;
    set({ busy: true, error: '', toEdit: '' });
    if (!(await ctx.reload())) { if (ctx.alive) set({ busy: false, error: ctx.loadError }); return; }
    if (questionIsOld(asked.asked, ctx.state)) { set({ busy: false, asked: nowAsked(), error: O.changed }); return; }
    try {
      const { stop, toEdit = '', answer } = await keepingEdit(ctx, () => ctx.calls.comparePick(asked.run.id, asked.take));
      if (stop) set({ busy: false, error: stop, toEdit });
      else await adopt(answer, asked);
    } catch (err) {
      if (!ctx.alive) return;
      if (lostReply(err) && await arrived(asked.run.id, asked.take)) { await adopt(null, asked); return; }
      set({ busy: false, error: plainError(err) });
    }
  }

  async function neither() {
    if (!free() || two().phase !== 'results') return;
    const { run } = two();
    set({ busy: true, take: null, error: '' });
    try {
      await ctx.calls.comparePick(run.id, 'none');
    } catch (err) {
      if (!ctx.alive) return;
      if (!lostReply(err) || !(await arrived(run.id, null))) { set({ busy: false, error: plainError(err) }); return; }
    }
    if (!ctx.alive) return;
    flow.stop();
    ctx.focusSel = OPENER;
    ctx.update({ two: Object.freeze({ ...TWO_QUIET, message: T.doneNone }) });
    none();
  }

  return { open, close, ask, more, again: open, take, keep, confirm, none: neither };
}
