// "Mix looks for me" and "One look for all": what the route does with the rules of mix.js (P1D D2). One transaction writes the
// looks (line_looks) and ONE pick row (ai_picks) that holds every row it replaced and the rev of every row it wrote, so the
// Undo of P1B puts every line back exactly. Nothing here adds a version, makes a job or touches an approval: a look is not
// part of the script version.
//   Mix       source 'ai', actor 'ai': the AI's lines only; his own picks are locked and kept; never Paper drawing, and only looks
//             Next: Post can put into the video (VIDEO_LOOKS: not 3D yet).
//   One look  source 'owner', actor 'owner': every line, his picks included (his explicit choice; Paper drawing is allowed).
import { AppError, conflict } from '../core/errors.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { currentVersion, getItem } from '../content/store.js';
import { recordPick } from '../ai-picks/store.js';
import { VIDEO_LOOKS } from './availability.js';
import { CLIPS_PER_MIX } from './limits.js';
import { applyPlan } from './line-looks.js';
import { readEnvironment } from './make-state.js';
import { mixLooks, oneLook } from './mix.js';
import { planLooks } from './plan.js';
import { looksView } from './service.js';
import { lineHash, wordsOf } from './text-hash.js';

export const MIX_REASON = 'Mixed so no two shots look the same.';
export const ONE_REASON = 'You chose one look for all lines.';
export const STALE = 'The looks changed in another window. Reload.';

/** The version to work on. 404 unknown video, 409 no script yet, 409 not_make_video for a video made from his recording. */
export function scriptVersion(db, contentId) {
  getItem(db, contentId);
  const version = currentVersion(db, contentId);
  if (!version) throw conflict('There is no script yet.', 'Write the script first, then make it shot by shot.');
  if (isRecordingOrigin(version.package)) {
    throw new AppError('not_make_video', 'This video starts from your recording, so it is not made shot by shot.', { status: 409, hint: 'Open it in Edit to change it.' });
  }
  return version;
}

/** `revs` (a Map line id -> rev, or null) must be exactly what the screen saw: a line that moved, came or went is stale. */
export function assertFresh(lines, revs) {
  if (!revs) return;
  const now = new Map(lines.map((l) => [l.lineId, l.rev]));
  const same = revs.size === now.size && [...now].every(([id, rev]) => revs.get(id) === rev);
  if (!same) throw conflict(STALE, 'Reload the page to see the latest looks.');
}

/**
 * The lines as mixLooks reads them. A line with no look yet takes the look the Script plan would give it (nothing is written for
 * that). Real screen needs a page to show, and that is per line: a line whose scene has no page may not get it, however many
 * pages the video has as sources (the shot maker would have nothing to capture).
 */
function mixLines(version, view) {
  const scenes = new Map(version.package.scenes.map((s) => [s.id, s]));
  const planned = new Map(planLooks({ scenes: version.package.scenes, storyboard: version.package.storyboard ?? null, rows: [], madeAs: view.madeAs }).map((e) => [e.lineId, e.look]));
  return view.lines.map((l) => {
    const not = scenes.get(l.lineId)?.broll?.kind === 'page' ? [] : ['screen'];
    return l.look
      ? { lineId: l.lineId, role: l.role, look: l.look, source: l.source, not }
      : { lineId: l.lineId, role: l.role, look: planned.get(l.lineId) ?? null, source: planned.has(l.lineId) ? 'ai' : null, not };
  });
}

const NOT_IN_VIDEO = 'It cannot go into the video yet.';

/** Mix plans only looks Next: Post can put into the video: a look with a maker but no way into the video (3D) is left out, with why. */
const forMix = (availability) => Object.freeze(Object.fromEntries(Object.entries(availability ?? {}).map(([key, entry]) => [
  key, VIDEO_LOOKS.includes(key) || entry?.available !== true ? entry : Object.freeze({ ...entry, available: false, reason: NOT_IN_VIDEO }),
])));

/** What each mode writes: the rule's answer and how it is written. */
function choose(mode, { version, view, body, availability }) {
  if (mode === 'one') {
    const result = oneLook({ lines: view.lines.map((l) => ({ lineId: l.lineId })), look: body.look, availability, madeAs: view.madeAs });
    return { result, write: { source: 'owner', actor: 'owner', replaceOwner: true }, rowReason: () => '', pickReason: ONE_REASON };
  }
  const result = mixLooks({ lines: mixLines(version, view), availability: forMix(availability), locked: [], limits: { CLIPS_PER_MIX }, madeAs: view.madeAs });
  return { result, write: { source: 'ai', actor: 'ai', replaceOwner: false }, rowReason: (a) => a.reason, pickReason: MIX_REASON };
}

/** The rows applyPlan takes: the words and hash of each line, and the rev it has now (0 with no row). */
function entriesOf(version, view, assignments, rowReason) {
  const scene = new Map(version.package.scenes.map((s) => [s.id, s]));
  const rev = new Map(view.lines.map((l) => [l.lineId, l.rev]));
  return assignments.map((a) => ({
    lineId: a.lineId, look: a.look, reason: rowReason(a),
    textHash: lineHash(scene.get(a.lineId).narration), words: wordsOf(scene.get(a.lineId).narration), rev: rev.get(a.lineId),
  }));
}

function writeLooks(ctx, contentId, body, availability) {
  const { db } = ctx;
  const version = scriptVersion(db, contentId);
  const view = looksView(ctx, contentId, { canWrite: true });
  assertFresh(view.lines, body.revs);
  const mode = choose(body.mode, { version, view, body, availability });
  const done = applyPlan(db, { contentId, versionId: version.id, entries: entriesOf(version, view, mode.result.assignments, mode.rowReason), ...mode.write });
  // Nothing changed (a second Mix that picks the same looks) = nothing to undo, so no pick.
  const pick = done.after.length
    ? recordPick(db, { contentId, versionId: version.id, kind: 'look', target: 'looks', before: done.before, after: done.after, actor: done.actor, reason: mode.pickReason })
    : null;
  const { lines } = looksView(ctx, contentId, { canWrite: true });
  return Object.freeze({ lines, pickId: pick?.id ?? null, skipped: mode.result.skipped, notes: mode.result.notes });
}

/**
 * body = { mode: 'mix' | 'one', look?, revs?: Map }. -> { lines, pickId, skipped, notes }.
 * 404 unknown video; 409 stale revs, not_make_video, look_unavailable (One look on a look that cannot be made now).
 */
export async function mixOrOne(ctx, contentId, body, { checks, deps }) {
  scriptVersion(ctx.db, contentId);
  const { availability } = await readEnvironment(ctx, contentId, { canWrite: true, checks, deps });
  return ctx.db.tx(() => writeLooks(ctx, contentId, body, availability));
}
