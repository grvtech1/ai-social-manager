// App v5 P1D (PR D4): the Make screen's changes. They run one at a time through one queue; a repeat of a change that is still
// waiting (a double click: same key) is dropped. After every change, done or refused, the screen reads the shots again (a
// stale rev is not repeated forever) and polls while a shot is queued or making. Only Next: Check (nextActions) takes an OK away,
// and only after the server asked and he confirmed.
import { STRINGS, fmt } from '../../strings/en.js';
import { createQueue } from '../edit/edit.queue.js';
import { errorParts } from './make.api.js';
import { heavyNotMade, shotOf } from './board.model.js';
import { nextState } from './next.model.js';
import { withRecapture } from './recapture.model.js';
import { reuseButton, selectedLine, sideButtons } from './shot.model.js';
import { focusInPlace } from '../../core/focus-in-place.js';

const M = STRINGS.make;
const R = M.reuse;
const START_MAX = 3600; // seconds into a reel: the server's own limit

/**
 * run(where, key, task, patch): where = 'shot' | 'looks' (where an error shows); key = what the change is; patch = ui meanwhile
 * (an object, or a function read when the change starts, so a change that waited in the queue does not undo what came between).
 */
function createRunner(ctx) {
  const pending = new Set();
  const queue = createQueue((err) => { ctx.set({ busy: false, remaking: null, error: { where: 'shot', ...errorParts(err) } }); ctx.draw(); });
  return function run(where, key, task, patch = {}) {
    if (pending.has(key)) return undefined;
    pending.add(key);
    return queue.add(async () => {
      try {
        ctx.set({ busy: true, error: null, confirm: null, ...(typeof patch === 'function' ? patch() : patch) });
        ctx.draw();
        let failed = null;
        try { await task(); } catch (err) { failed = err; }
        ctx.refresher.wrote(); // a refresh that began before this change is dropped
        if (!failed) ctx.poller.resume(); // the server took a change: polling (stopped on a 4xx) starts over
        await ctx.refreshAfterChange(); // a 4xx here stops it again
        ctx.set({ busy: false, remaking: null, ...(failed ? { error: { where, ...errorParts(failed) } } : {}) });
        ctx.draw();
        ctx.poller.kick();
      } finally {
        pending.delete(key);
      }
    });
  };
}

const lineNow = (ctx, lineId) => ctx.state.lines.find((l) => l.lineId === lineId);
/** A patch that takes this line off the shots Next: Check found without a page (a remake or a new look makes the mark wrong). */
const unmarked = (ctx, lineId) => ({ recapture: (ctx.ui.recapture ?? []).filter((id) => id !== lineId) });
const withSession = (ctx, patch) => ({ session: { ...ctx.ui.session, ...patch } });
const WAIT_MAX = 300;
const plainText = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, WAIT_MAX) : fallback);
/** The remake answer when the engine's queue was full (state "wait", no job): what to show on that shot, else null. */
const waitOf = (lineId, answer) => (answer?.shot?.state === 'wait' ? { lineId, message: plainText(answer.wait?.message, M.waitTitle), fix: plainText(answer.wait?.fix, M.fixGeneric) } : null);

/** What he chose for the line's 3D shot since the last make ([]: nothing, or the line is not 3D), and the choices without this line's once a job took it (a full queue took nothing). */
const threeOf = (ctx, lineId) => (lineNow(ctx, lineId)?.look === '3d' && ctx.ui.threeAction?.[lineId] ? [ctx.ui.threeAction[lineId]] : []);
const threeSent = (ctx, lineId, answer) => (answer?.shot?.state === 'wait' ? {} : { threeAction: Object.fromEntries(Object.entries(ctx.ui.threeAction ?? {}).filter(([k]) => k !== lineId)) });

/** The selected shot: his look pick, Make it again, Undo last change. Each reads the line's newest rev when it runs. */
function shotActions(ctx, run, undoPick) {
  const selected = () => selectedLine(ctx.state, ctx.ui.selected);
  function pickLook(look) {
    const l = selected();
    if (!l || l.look === look) return;
    run('shot', `look:${l.lineId}:${look}`, async () => {
      const now = lineNow(ctx, l.lineId) ?? l;
      await ctx.calls.setLook(ctx.id, l.lineId, look, now.rev);
      ctx.set(withSession(ctx, { changes: [...ctx.ui.session.changes, { lineId: l.lineId, from: now.look, to: look }] }));
    }, () => unmarked(ctx, l.lineId));
  }
  /** Word or Repair for the selected 3D shot: only remembered here (no job, no call); Make it again sends it. */
  function pickAction(action) {
    const l = selected();
    if (!l) return;
    ctx.set({ threeAction: { ...ctx.ui.threeAction, [l.lineId]: action } });
    ctx.draw();
  }
  /** What he typed in the "What the clip shows" box: only for a clip line the script wrote no shot for. */
  const typedShot = (lineId) => {
    const line = lineNow(ctx, lineId);
    const needs = line?.look === 'clip' && ctx.state.shots.some((s) => s.lineId === lineId && s.look === 'clip' && s.needsShot);
    return needs ? ctx.ui.shotTexts?.[lineId] ?? null : null;
  };
  const typeShot = (lineId, text) => {
    ctx.set({ shotTexts: { ...ctx.ui.shotTexts, [lineId]: String(text ?? '') } }); // no redraw: the box already shows it
    ctx.shotDrafts?.typed(lineId, text, lineNow(ctx, lineId)?.text); // W1.4: kept in the browser until the shot is sent
  };
  const withoutNote = (lineId) => Object.fromEntries(Object.entries(ctx.ui.shotNotes ?? {}).filter(([k]) => k !== lineId));
  /**
   * The shot went out with `words` (not "wait": the queue was full and nothing was taken): the notice goes, and the kept typing too, unless
   * he typed on while it was being sent (then the box holds more than was sent, and that stays kept).
   */
  const sent = (lineId, answer, words) => {
    if (answer?.shot?.state === 'wait') return;
    if ((ctx.ui.shotTexts?.[lineId] ?? '') === (words ?? '')) ctx.shotDrafts?.forget(lineId);
    ctx.set({ shotNotes: withoutNote(lineId) });
  };
  /** "Use the saved version": the box goes back to empty (nothing is saved for it), the kept typing and the notice go. */
  function discardShotDraft(lineId) {
    ctx.shotDrafts?.forget(lineId);
    ctx.set({ shotTexts: { ...ctx.ui.shotTexts, [lineId]: '' }, shotNotes: withoutNote(lineId) });
    ctx.draw();
    ctx.$('#mk-shot-text')?.focus();
  }
  const remake = (lineId) => run('shot', `remake:${lineId}`, async () => {
    const words = typedShot(lineId);
    const answer = await ctx.calls.remake(ctx.id, lineId, null, words, ctx.state.versionId, ...threeOf(ctx, lineId));
    sent(lineId, answer, words);
    ctx.set({ wait: waitOf(lineId, answer), ...threeSent(ctx, lineId, answer) });
  }, () => ({ remaking: lineId, wait: null, ...unmarked(ctx, lineId) }));
  /**
   * The full-size 3D shot (P06 C1). A full queue comes back as the same wait as Make it again. The job's id is remembered from the answer that
   * queued it, for Save this shot: the read carries it too (shot.master.jobId) and wins. A save the server took is remembered for this visit.
   */
  const remembered = (lineId, answer) => (typeof answer?.job?.id === 'string' ? { masterJobs: { ...ctx.ui.masterJobs, [lineId]: answer.job.id } } : {});
  const master = (lineId) => run('shot', `master:${lineId}`, async () => {
    const answer = await ctx.calls.master(ctx.id, lineId, ctx.state.versionId);
    ctx.set({ wait: waitOf(lineId, answer), ...remembered(lineId, answer), savedNow: (ctx.ui.savedNow ?? []).filter((id) => id !== lineId) });
  }, () => ({ wait: null }));
  const promote = (lineId) => run('shot', `promote:${lineId}`, async () => {
    const jobId = shotOf(ctx.state, lineId, '3d')?.master?.jobId ?? ctx.ui.masterJobs?.[lineId] ?? null;
    const answer = await ctx.calls.promote(ctx.id, lineId, { versionId: ctx.state.versionId, jobId });
    if (answer?.state === 'saved') ctx.set({ savedNow: [...new Set([...(ctx.ui.savedNow ?? []), lineId])] });
  });
  /**
   * A file he chose for the line (P08 C5): a clip from one of his reels on a 3D line (the clip and its timeline file, and the second of the reel it starts at), or
   * his own Paper drawing (one file). The chooser opens first, inside the click; what he chose is checked here, then the server judges the files.
   */
  const typeFrom = (lineId, text) => ctx.set({ reuseFrom: { ...ctx.ui.reuseFrom, [lineId]: String(text ?? '') } }); // no redraw: the field already shows it
  const startOf = (text) => {
    const t = String(text ?? '').trim();
    const n = t === '' ? 0 : Number(t);
    return Number.isFinite(n) && n >= 0 && n <= START_MAX ? n : null;
  };
  const refuse = (message, hint) => Object.assign(new Error(message), { hint });
  const isTimeline = (f) => /\.json$/i.test(f.name) || f.type === 'application/json';
  const chosen = (kind, files) => {
    if (kind === 'drawing') {
      if (files.length > 1) throw refuse(R.manyDrawings, R.manyDrawingsFix);
      return { file: files[0] };
    }
    const timelines = files.filter(isTimeline);
    const clips = files.filter((f) => !isTimeline(f));
    if (clips.length > 1 || timelines.length > 1) throw refuse(R.manyClips, R.together);
    if (!clips.length) throw refuse(R.noClip, R.together);
    if (!timelines.length) throw refuse(R.noTimeline, R.together);
    return { file: clips[0], timeline: timelines[0] };
  };
  let choosing = false;
  async function reuse(lineId) {
    if (choosing) return;
    const line = lineNow(ctx, lineId);
    const button = line ? reuseButton(ctx.state, line) : null;
    if (!button || button.off) return undefined;
    const fromS = button.from ? startOf(ctx.ui.reuseFrom?.[lineId]) : 0;
    if (fromS === null) { ctx.set({ error: { where: 'shot', message: R.startBad, fix: R.startBadFix } }); ctx.draw(); return undefined; }
    choosing = true;
    try {
      const files = await ctx.choose(button.kind); // open inside the original click
      if (!files.length || ctx.alive?.() === false) return;
      return await run('shot', `reuse:${lineId}`, async () => {
        await ctx.calls.reuse(ctx.id, lineId, { kind: button.kind, versionId: ctx.state.versionId, ...chosen(button.kind, files), ...(button.from ? { fromS } : {}) });
        ctx.set({ savedNow: [...new Set([...(ctx.ui.savedNow ?? []), lineId])] });
      });
    } finally {
      choosing = false;
    }
  }
  function sideUndo() {
    const l = selected();
    const b = sideButtons(ctx.state, l, ctx.ui.session).undo;
    if (b.kind === 'mix') { undoPick(b.pickId); return; }
    if (b.kind !== 'look') return;
    run('shot', `side-undo:${l.lineId}`, async () => {
      await ctx.calls.setLook(ctx.id, l.lineId, b.change.from, (lineNow(ctx, l.lineId) ?? l).rev);
      const at = ctx.ui.session.changes.lastIndexOf(b.change);
      ctx.set(withSession(ctx, { changes: ctx.ui.session.changes.filter((_, k) => k !== at) }));
    });
  }
  return { pickLook, pickAction, remake, master, promote, reuse, typeFrom, typeShot, discardShotDraft, sideUndo };
}

/** The whole video: Mix, One look, Undo of a pick, Make the rest, Pick looks for lines with none. */
function looksActions(ctx, run) {
  const mix = () => run('looks', 'mix', async () => {
    const a = await ctx.calls.mix(ctx.id, { mode: 'mix', lines: ctx.state.lines, versionId: ctx.state.versionId });
    const skipped = Array.isArray(a?.skipped) ? a.skipped.map((s) => String(s?.reason ?? '')).filter(Boolean) : [];
    const notes = Array.isArray(a?.notes) ? a.notes.map(String) : [];
    ctx.set({ oneOpen: false, note: { kind: 'mix', pickId: a?.pickId ?? null, text: M.mixReason, skipped, notes }, ...withSession(ctx, { mixPickId: a?.pickId ?? null }) });
  });
  const oneLook = (look) => run('looks', `one:${look}`, async () => {
    const a = await ctx.calls.mix(ctx.id, { mode: 'one', look, lines: ctx.state.lines, versionId: ctx.state.versionId });
    const label = ctx.state.looks.find((l) => l.key === look)?.name ?? look;
    ctx.set({ oneOpen: false, note: { kind: 'one', pickId: a?.pickId ?? null, text: fmt(M.oneDone, { look: label }) }, ...withSession(ctx, { mixPickId: a?.pickId ?? null }) });
  });
  const undoPick = (pickId) => run('looks', `undo:${pickId}`, async () => {
    const a = await ctx.calls.undo(ctx.id, pickId);
    const n = Array.isArray(a?.kept) ? a.kept.length : 0; // the server sends the ids of the lines he changed since (undo-look.js)
    const kept = n > 0 ? (n === 1 ? M.keptOne : fmt(M.keptMany, { n })) : '';
    ctx.set({ note: { kind: 'done', text: `${M.undone}${kept}` }, ...withSession(ctx, { mixPickId: null }) });
  });
  /**
   * One refused shot does not stop the others: the one-run refusal of an AI clip is skipped (the clip waits), any other refusal is
   * shown after the rest were asked. A full engine queue (3D wait) stops it: pressing on would only meet the same answer.
   */
  const makeRest = () => run('looks', 'rest', async () => {
    let first = null;
    const { versionId } = ctx.state; // the version the press was made on: a newer one met during the loop is refused, never used
    for (const c of heavyNotMade(ctx.state)) {
      let answer = null;
      try {
        answer = await ctx.calls.remake(ctx.id, c.lineId, null, null, versionId, ...threeOf(ctx, c.lineId));
        ctx.set(threeSent(ctx, c.lineId, answer));
      } catch (err) {
        if (err?.code !== 'clip_run_active') first = first ?? err;
      }
      const wait = waitOf(c.lineId, answer);
      if (wait) { ctx.set({ wait }); break; }
    }
    if (first) throw first;
  });
  const plan = () => run('looks', 'plan', () => ctx.calls.plan(ctx.id));
  return { mix, oneLook, undoPick, makeRest, plan };
}

/**
 * Next: Check, the one change that makes a new version of the video. The server asks first when that would take an OK back
 * (409 needs_confirm): the screen shows the warning (a question, not an error) and Confirm sends the same call with confirm:true, and with
 * confirmThreeD:true when the question was the 3D one (details.threeD): he confirms the sentence he read.
 * A refusal shows its words and Fix in the head; a good answer goes to Check (the Review screen).
 */
function nextActions(ctx, run) {
  /** The server named shots whose captured page is gone: mark them (only lines this screen has) so each card says what to do. */
  const markNoPage = (err) => {
    const known = new Set(ctx.state.lines.map((l) => l.lineId));
    const named = (Array.isArray(err.details?.shots) ? err.details.shots : []).filter((id) => known.has(id));
    ctx.set({ recapture: [...new Set([...(ctx.ui.recapture ?? []), ...named])] });
  };
  const send = async (confirm, confirmThreeD) => {
    try {
      const answer = await ctx.calls.apply(ctx.id, { lines: ctx.state.lines, confirm, confirmThreeD, versionId: ctx.state.versionId });
      // Saved, but no video is being made (it waits for his recording or his OK on the picture plan): Check would find nothing to look at.
      if (typeof answer?.waitingFor === 'string' && answer.waitingFor) throw Object.assign(new Error(fmt(M.heldMsg, { what: answer.waitingFor })), { hint: M.heldFix });
    } catch (err) {
      if (err?.code === 'no_page_for_line') markNoPage(err);
      // A Confirm to the looks-only question can meet the 3D one (a shot was saved meanwhile): that is asked as a question too. The 3D Confirm itself never loops.
      const asksThreeD = err?.code === 'needs_confirm' && err.details?.threeD === true && !confirmThreeD;
      if (err?.code !== 'needs_confirm' || (confirm && !asksThreeD)) throw err;
      ctx.set({ confirm: { ...errorParts(err), ...(err.details?.threeD === true ? { threeD: true } : {}) } });
      ctx.draw();
      focusInPlace(ctx.$('[data-act="apply-cancel"]')); // never the yes: a second Enter must not send
      return;
    }
    ctx.go(`#/review/${encodeURIComponent(ctx.id)}`); // the new version is being made: Check follows the work and is the next step, Post comes after his OK
  };
  // the question is read before run: it clears the strip
  const apply = (confirm) => {
    const confirmThreeD = confirm === true && ctx.ui.confirm?.threeD === true;
    return nextState(withRecapture(ctx.state, ctx.ui.recapture)).can ? run('next', 'apply', () => send(confirm, confirmThreeD)) : undefined;
  };
  const cancelApply = () => {
    ctx.set({ confirm: null });
    ctx.draw();
    ctx.$('[data-act="next"]')?.focus();
  };
  return { next: () => apply(false), apply, cancelApply };
}

/** ctx = { id, calls, state, ui, set, draw, refresher, refreshAfterChange, poller }. */
export function createActions(ctx) {
  const run = createRunner(ctx);
  const looks = looksActions(ctx, run);
  return Object.freeze({ ...looks, ...nextActions(ctx, run), ...shotActions(ctx, run, looks.undoPick) });
}
