// The plan of an edit, told in numbers: where each word of his takes lands in the video, the parts the video plays and how long it gets. It is
// the join's own plan (planStoryJoin), so what Edit shows and plays is what the video will be. Nothing is made here and no job is asked for.
import { getItem, getVersion } from './store.js';
import { draftAsIs } from './edit-drafts.js';
import { withHisTakes } from './editor-source.js';
import { LINES_ENGINE, planStoryJoin } from './story-plan.js';
import { joinedCaptionWords, shownWords } from './caption-words.js';
import { coldOpenDuration } from './cold-open.js';
import { withPauseRule } from './pause-rule.js';
import { withoutEmptyPoints } from './empty-points.js';
import { takesOf } from './takes-job.js';
import { coldOpenPlays } from '../media/render.js';
import { savedTranscript } from '../media/transcript.js';
import { FPS } from '../edit/cut.js';
import { AppError, conflict } from '../core/errors.js';

const r3 = (x) => Math.round(x * 1000) / 1000;

/** The join's plan of one package of a video, made from its takes as they are: { edit, shifts, ... } (story-plan.js). `version`: the saved one it is, or is a draft of. */
export function planOf({ db, settings, contentId, pkg, version, ...stubs }) {
  const takeRows = Object.fromEntries(takesOf(db, contentId).map((t) => [t.id, t]));
  return planStoryJoin({ db, settings, pkg: withPauseRule(db, pkg, version), takeRows, transcriptOf: savedTranscript, ...stubs });
}

/** Each take in the video: { id, starts, ends }, by the number of the word in its transcript; null for a word that is not in the video. */
function wordsByTake(places) {
  const byTake = Map.groupBy(places, (p) => p.takeId);
  return [...byTake].map(([id, mine]) => {
    const first = new Map(mine.toReversed().map((p) => [p.word, p])); // a word said in two places stands at its first
    const all = Array.from({ length: Math.max(...first.keys()) + 1 }, (_, i) => first.get(i));
    return { id, starts: all.map((p) => p?.start ?? null), ends: all.map((p) => p?.end ?? null) };
  });
}

/** The parts the video plays, in its order: seconds of the take's file, where the part starts in the video, and its speed. */
function piecesOf({ segments, speed }) {
  let frame = 0;
  return segments.map((s) => {
    const at = frame / FPS;
    frame += s.frames;
    return { takeId: s.takeId, in: r3(s.in), out: r3(s.out), at: r3(at), rate: s.speed ?? speed };
  });
}

/** The join's plan as the page is told it: { seconds, pace, takes, pieces, lines: [{ id, start, end, shown? }] }. All times but in and out are seconds of the video. shown: shownWords() */
export const planTold = (edit, shown = {}) => ({ seconds: edit.seconds, pace: edit.speed, takes: wordsByTake(edit.places), pieces: piecesOf(edit), lines: edit.lines.map(({ id, start, end }) => ({ id, start, end, ...(shown[id] ? { shown: shown[id] } : {}) })) });

/** How long the clip that opens the video lasts, from the join's plan as the render has it (render.js coldOpenEnd); 0: none does. */
export function openingSeconds(db, settings, pkg, { edit, geometry }) {
  if (!coldOpenPlays(db, settings, withHisTakes(pkg))) return 0;
  const { words, everyWord } = joinedCaptionWords({ db, pkg, joinedFrom: { ...geometry, lines: edit.lines }, words: edit.words });
  return r3(coldOpenDuration(pkg.scenes[0].narration, (everyWord ?? words)[0], edit.markers[0] ?? edit.seconds));
}

/** The plan of a package of a draft, told under the names that package has for its sentences: { edit: the join's own, told: { ...planTold, coldOpen (openingSeconds) } }. */
export async function toldPlan({ db, settings, contentId, pkg: draft, version, ...stubs }) {
  const pkg = withoutEmptyPoints(draft); // as it is saved: a point he cut all of is not in the video
  const idOf = new Map(pkg.takePlan.lines.map((l, i) => [l.id, draft.takePlan.lines[i].id])); // folding points keeps the order of the sentences
  const plan = await planOf({ db, settings, contentId, pkg, version, ...stubs });
  const told = planTold(plan.edit, shownWords(db, pkg, plan));
  return { edit: plan.edit, told: { ...told, coldOpen: openingSeconds(db, settings, pkg, plan), lines: told.lines.map((l) => ({ ...l, id: idOf.get(l.id) })) } };
}

/** The plan of the draft as it stands: { rev, ...planTold, coldOpen (openingSeconds) }, or { rev, why } in the join's own words when it cannot be joined as it is. */
export async function editorPlan({ db, settings, contentId, ...stubs }) {
  getItem(db, contentId);
  const draft = draftAsIs(db, contentId);
  if (!draft) throw conflict('Open the editor draft first');
  if (draft.package.takePlan?.engine !== LINES_ENGINE) throw conflict('This video is not cut from your takes line by line');
  try {
    return { rev: draft.rev, ...(await toldPlan({ db, settings, contentId, pkg: draft.package, version: getVersion(db, draft.baseVersionId), ...stubs })).told };
  } catch (err) {
    if (err instanceof AppError && err.code === 'validation_failed') return { rev: draft.rev, why: err.message };
    throw err;
  }
}
