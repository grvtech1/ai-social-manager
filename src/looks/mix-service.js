// "Mix looks for me" and "One look for all": what the route does with the rules of mix.js (P1D D2). One transaction writes the
// looks (line_looks) and ONE pick row (ai_picks) that holds every row it replaced and the rev of every row it wrote, so the
// Undo of P1B puts every line back exactly. Nothing here adds a version, makes a job or touches an approval: a look is not
// part of the script version.
//   Mix       source 'ai', actor 'ai': the AI's lines only; his own picks are locked and kept; never Paper drawing, and only looks
//             Next: Check can put into the video (VIDEO_LOOKS: not 3D yet). A line with nothing to show in 3D (what-to-show.js) is never given 3D.
//   One look  source 'owner', actor 'owner': every line, his picks included (his explicit choice; Paper drawing is allowed).
import { AppError, conflict } from '../core/errors.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { modelObjects } from '../reels/engine-config.js';
import { whatToShow } from '../reels/what-to-show.js';
import { currentVersion, getItem } from '../content/store.js';
import { recordPick } from '../ai-picks/store.js';
import { VIDEO_LOOKS } from './availability.js';
import { clipLinesOf } from './clip-rows.js';
import { CLIPS_PER_MIX } from './limits.js';
import { CAPTURE_REQUIRED, SOURCE_CHECK, lineEvidence } from './line-evidence.js';
import { applyPlan } from './line-looks.js';
import { readEnvironment } from './make-state.js';
import { mixLooks, oneLook } from './mix.js';
import { planLooks } from './plan.js';
import { looksView } from './service.js';
import { mixBlock, shotBlocks } from './shot-blocks.js';
import { lineHash, wordsOf } from './text-hash.js';

export const MIX_REASON = 'Mixed the looks so neighbouring shots differ where they can.';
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

export const OUTDATED = 'This page shows an older version of the script. Reload.';

/**
 * `versionId` = the script version the screen showed (GET Make's versionId). A change is made only on that version: a newer
 * version can keep every line's rev, so the revs alone cannot tell. A page that sends no version (an older page) is never trusted.
 */
export function assertSeenVersion(version, versionId) {
  if (typeof versionId !== 'string' || versionId !== version.id) throw conflict(OUTDATED, 'Reload the page to see the latest version.');
}

/** `revs` (a Map line id -> rev, or null) must be exactly what the screen saw: a line that moved, came or went is stale. */
export function assertFresh(lines, revs) {
  if (!revs) return;
  const now = new Map(lines.map((l) => [l.lineId, l.rev]));
  const same = revs.size === now.size && [...now].every(([id, rev]) => revs.get(id) === rev);
  if (!same) throw conflict(STALE, 'Reload the page to see the latest looks.');
}

/** The looks this line must not get: Real screen with no page or recording to show (his recording is a real screen too), 3D with nothing to show in it, and a look whose new shot could never play there (`shut`, shot-blocks.js). */
export function bansOf(scene, objects, shut = () => false) {
  const screen = ['page', 'recording'].includes(scene?.broll?.kind) ? [] : ['screen'];
  const nothing3d = whatToShow({ narration: scene?.narration, objects }) ? [] : ['3d'];
  return [...new Set([...screen, ...nothing3d, ...['clip', 'screen', '3d'].filter(shut)])];
}

/**
 * The lines as mixLooks reads them. A line with no look yet takes the look the Script plan would give it (nothing is written for
 * that). Real screen needs a page to show, and that is per line: a line whose scene has no page may not get it, however many
 * pages the video has as sources (the shot maker would have nothing to capture).
 */
function mixLines(version, view, objects, settings, noClip) {
  const blocks = shotBlocks(version.package, settings);
  const scenes = new Map(version.package.scenes.map((s) => [s.id, s]));
  const planned = new Map(planLooks({ scenes: version.package.scenes, storyboard: version.package.storyboard ?? null, rows: [], madeAs: view.madeAs }).map((e) => [e.lineId, e.look]));
  return view.lines.map((l) => {
    const not = bansOf(scenes.get(l.lineId), objects, (look) => (look === 'clip' && noClip(l.lineId)) || mixBlock(version.package, blocks, l.lineId, look) !== null);
    return l.look
      ? { lineId: l.lineId, role: l.role, look: l.look, source: l.source, not }
      : { lineId: l.lineId, role: l.role, look: planned.get(l.lineId) ?? null, source: planned.has(l.lineId) ? 'ai' : null, not };
  });
}

const NOT_IN_VIDEO = 'It cannot go into the video yet.';

/** Mix plans only looks Next: Check can put into the video: a look with a maker but no way into the video (3D) is left out, with why. */
const forMix = (availability) => Object.freeze(Object.fromEntries(Object.entries(availability ?? {}).map(([key, entry]) => [
  key, VIDEO_LOOKS.includes(key) || entry?.available !== true ? entry : Object.freeze({ ...entry, available: false, reason: NOT_IN_VIDEO }),
])));

/**
 * The steps of a continuous demo, resolved before the search (line-evidence.js): a step with its proof is kept on Real screen;
 * a step waiting for its proof, or that needs a source check, is left as it is. Never another line's page.
 */
function stepsOf(evidence, lines) {
  return lines.flatMap((l) => {
    const e = evidence.get(l.lineId);
    if (!e?.required || e.kind === 'media') return []; // his media plays as it is: Mix treats the line as before
    return [e.status === 'ok' ? { lineId: l.lineId, look: 'screen', write: true } : { lineId: l.lineId, look: l.look ?? null, write: false }];
  });
}

/**
 * The two AI clips of a video, for a Mix: a line that has used one (`used`, clip-rows.js clipLinesOf) and a line he set to one both count. { cap: how many
 * lines it may set to a clip, noClip(lineId): not this line }. With both taken, only a line that has used one may keep it.
 */
function clipRoom(used, lines) {
  const chosen = lines.filter((l) => l.source === 'owner' && l.look === 'clip').map((l) => l.lineId);
  const left = CLIPS_PER_MIX - new Set([...used, ...chosen]).size;
  return left > 0 ? { cap: left, noClip: () => false } : { cap: Math.max(0, CLIPS_PER_MIX - chosen.length), noClip: (lineId) => !used.has(lineId) };
}

/** What each mode writes: the rule's answer and how it is written. */
function choose(mode, { version, view, body, availability, evidence, objects, settings, clipRuns }) {
  if (mode === 'one') {
    const result = oneLook({ lines: view.lines.map((l) => ({ lineId: l.lineId })), look: body.look, availability, madeAs: view.madeAs });
    return { result, write: { source: 'owner', actor: 'owner', replaceOwner: true }, rowReason: () => '', pickReason: ONE_REASON };
  }
  const room = clipRoom(clipRuns, view.lines);
  const lines = mixLines(version, view, objects, settings, room.noClip);
  const result = mixLooks({ lines, availability: forMix(availability), locked: [], limits: { CLIPS_PER_MIX: room.cap }, madeAs: view.madeAs, steps: stepsOf(evidence, lines) });
  return { result, write: { source: 'ai', actor: 'ai', replaceOwner: false }, rowReason: (a) => a.reason, pickReason: MIX_REASON };
}

const shotsText = (ns) => (ns.length === 1 ? `Shot ${ns[0]}` : `Shots ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`);

/** What the demo steps need after the change: a capture first, or a check that his look still shows the real step. */
function evidenceNotes(evidence, lines) {
  const ns = (status) => lines.filter((l) => evidence.get(l.lineId)?.status === status).map((l) => l.n);
  const capture = ns(CAPTURE_REQUIRED);
  const check = ns(SOURCE_CHECK);
  return [
    ...(capture.length ? [`${shotsText(capture)} ${capture.length === 1 ? 'needs' : 'need'} a capture first: ${capture.length === 1 ? 'it has' : 'they have'} no page or recording of ${capture.length === 1 ? 'its' : 'their'} own.`] : []),
    ...(check.length ? [`${shotsText(check)} ${check.length === 1 ? 'needs' : 'need'} a source check: a real step shows the look you chose.`] : []),
  ];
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
  assertSeenVersion(version, body.versionId);
  const view = looksView(ctx, contentId, { canWrite: true });
  assertFresh(view.lines, body.revs);
  const evidence = lineEvidence(db, { contentId, pkg: version.package, lines: view.lines });
  const mode = choose(body.mode, { version, view, body, availability, evidence, objects: modelObjects(ctx.settings?.engineReels), settings: ctx.settings, clipRuns: clipLinesOf(db, { contentId, versionId: version.id, pkg: version.package }) });
  const done = applyPlan(db, { contentId, versionId: version.id, entries: entriesOf(version, view, mode.result.assignments, mode.rowReason), ...mode.write });
  // Nothing changed (a second Mix that picks the same looks) = nothing to undo, so no pick.
  const pick = done.after.length
    ? recordPick(db, { contentId, versionId: version.id, kind: 'look', target: 'looks', before: done.before, after: done.after, actor: done.actor, reason: mode.pickReason })
    : null;
  const { lines } = looksView(ctx, contentId, { canWrite: true });
  const after = lineEvidence(db, { contentId, pkg: version.package, lines });
  const notes = [...mode.result.notes, ...evidenceNotes(after, lines)];
  return Object.freeze({ lines, pickId: pick?.id ?? null, skipped: mode.result.skipped, notes: Object.freeze(notes) });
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
