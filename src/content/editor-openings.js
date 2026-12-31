// The openings he can choose from in Edit, and the join's own plan of the video that opens with one of them. Only read: nothing is changed, made or
// asked for. What an opening does to the draft is the editor command opening.use (opening-move.js); here it is tried on a copy, and one that is
// refused is not offered. The list has no plans: the plan of a long talk takes a second, so it is made for the one opening he wants to hear.
// Every sentence is told under the name the draft has for it now.
import { getItem, getVersion } from './store.js';
import { assertMovableRecording, draftAsIs } from './edit-drafts.js';
import { applyEditorCommand } from './edit-project.js';
import { toldPlan } from './editor-plan.js';
import { withHisTakes } from './editor-source.js';
import { withoutEmptyPoints } from './empty-points.js';
import { adviceOf, firstLine, leaves, namesAfter, resultPicks, saidLines, straightCut } from './opening.js';
import { assertEdited } from './opening-move.js';
import { greetingOf } from './opening-greeting.js';
import { assertOverDrawn, openingTakes } from './opening-context.js';
import { LINES_ENGINE, undecided } from './story-plan.js';
import { coldOpenPlays } from '../media/render.js';
import { AppError, conflict, invalid } from '../core/errors.js';

const MAX_TRIED = 3; // of the sentences that could go first
const NONE = Object.freeze({ code: 'none', message: 'No other sentence stands out. You can choose one yourself.' });
const FIXED = 'This video is not cut from your takes sentence by sentence, so its opening stays.';
const NOT_SAID = 'A sentence of your script is in no take. Record it or leave it out first.';

/** Why it cannot be done, for the page. Any other error is a fault of the app and goes on. */
function refusedBy(err) {
  if (!(err instanceof AppError) || !['validation_failed', 'conflict'].includes(err.code)) throw err;
  return { code: err.details?.opening ?? 'video', message: err.message };
}
/** [what `make` gives], or [] when it is refused. */
const allowed = (make) => { try { return [make()]; } catch (err) { refusedBy(err); return []; } };

/** Refuses when the video of the draft can get no other opening at all. */
function assertChangeable(db, contentId, pkg) {
  assertEdited(pkg);
  if (pkg.takePlan?.engine !== LINES_ENGINE) throw invalid(FIXED, { opening: 'lines' });
  if (undecided(pkg.takePlan).length) throw invalid(NOT_SAID, { opening: 'missing' });
  assertMovableRecording(db, contentId, pkg);
}

/** What every opening of a draft is worked out from. */
function deskOf({ db, settings, contentId, pkg }) {
  const takes = openingTakes(db, contentId, pkg);
  return { db, settings, pkg, takes, wordsByTake: Object.fromEntries(takes.map((t) => [t.id, t.words])), hidden: coldOpenPlays(db, settings, withHisTakes(withoutEmptyPoints(pkg))) };
}

/** An opening for the page, without its plan. next: the package that opens so. */
function told({ pkg, wordsByTake, hidden }, key, next, { lineId = null, why = null, command = null } = {}) {
  const [first] = saidLines(next, wordsByTake);
  const [from, to] = [first.words[0], first.words.at(-1)].map((w) => wordsByTake[first.takeId][w.index]);
  const advice = adviceOf(first, { seconds: to.end - from.start, hidden, left: lineId !== null && leaves(pkg.takePlan, lineId, wordsByTake) });
  return { next, opening: { key, lineId, words: first.text, why, advice, left: null, plan: null, command } };
}

/** An opening made by the command, as it would be in the draft. */
function changed(desk, command, more) {
  const { db, settings, pkg, takes } = desk;
  const next = applyEditorCommand({ package: pkg }, command, { takeSources: takes }).project.package;
  assertOverDrawn(db, settings, pkg, next);
  return told(desk, command.kind, next, { ...more, command });
}
const moved = (desk, kind, lineId, why = null, more = {}) => changed(desk, { type: 'opening.use', kind, lineId, ...more }, { lineId, why });
const straightIn = (desk) => (straightCut(desk.pkg, desk.wordsByTake) ? allowed(() => changed(desk, { type: 'opening.use', kind: 'straight', lineId: firstLine(desk.pkg).id })) : []);
/** The best sentence that may go first. */
function resultFirst(desk) {
  for (const { lineId, why } of resultPicks(desk.pkg, desk.wordsByTake).slice(0, MAX_TRIED)) {
    const found = allowed(() => moved(desk, 'result', lineId, why));
    if (found.length) return found;
  }
  return [];
}

/** The result first, with what "Skip the greeting too" would do: opening.greeting { words, why, command, plan, left, until }, and skip: that video. */
function withGreeting(desk, found) {
  const { lineId, why } = found.opening;
  const greeting = greetingOf(desk.pkg, desk.wordsByTake, lineId);
  if (!greeting) return found;
  const choice = (more) => ({ ...found.opening, greeting: { words: greeting.words, why: null, command: null, plan: null, left: null, until: null, ...more } });
  try {
    const skip = moved(desk, 'result', lineId, why, { skipGreeting: true });
    return { next: found.next, opening: choice({ command: skip.opening.command }), skip };
  } catch (err) {
    return { ...found, opening: choice({ why: refusedBy(err).message }) };
  }
}

/** Where the sentence was taken out: the second of the new video where the one after it starts to play, or null when no join is left there. */
function joinLeft(pkg, lineId, { lines, pieces }) {
  const order = pkg.scenes.flatMap((s) => pkg.takePlan.lines.filter((l) => l.sceneId === s.id && l.status === 'kept')).map((l) => l.id)
    .filter((id) => id === lineId || lines.some((l) => l.id === id)); // a greeting that is left out is not in the new video
  const [before, after] = [-1, 1].map((step) => lines.find((l) => l.id === order[order.indexOf(lineId) + step]));
  return before && after ? Math.max(before.end, pieces.findLast((p) => p.at <= after.start).at) : null;
}

/** The opening with the join's plan of its video. */
async function withPlan(pkg, { next, opening }, planned) {
  const plan = (await planned(next)).told;
  if (!opening.lineId) return { ...opening, plan };
  const nameOf = namesAfter(pkg, opening.lineId);
  const nameNow = new Map(pkg.takePlan.lines.map((l) => [nameOf(l.id), l.id]));
  const inDraft = { ...plan, lines: plan.lines.map((l) => ({ ...l, id: nameNow.get(l.id) })) };
  return { ...opening, left: joinLeft(pkg, opening.lineId, inDraft), plan: inDraft };
}

/** The result first with the plan of its video without the greeting, on the choice; unchanged when the greeting stays. until: where it was heard. */
async function skipPlanned(pkg, { opening, skip }, planned) {
  if (!skip) return opening;
  const { plan, left } = await withPlan(pkg, skip, planned);
  const until = plan.lines.map((l) => l.start).sort((a, b) => a - b)[1] ?? null;
  return { ...opening, greeting: { ...opening.greeting, plan, left, until } };
}

/**
 * { rev, openings, refused }: the first opening is the video as it is. `line`: a sentence he would like to go first (the opening 'own', with its
 * plan); `plan`: the key of the opening to make the plan of; `skip`: with 'result', the plan without the greeting. refused: { code, message }, why there is
 * no other opening or not the one asked for.
 */
export async function editorOpenings({ db, settings, contentId, rev, line = null, plan = null, skip = false, ...stubs }) {
  getItem(db, contentId);
  const draft = draftAsIs(db, contentId);
  if (!draft) throw conflict('Open the editor draft first');
  if (draft.rev !== rev) throw conflict('This draft changed in another window', 'Reload the draft, then look at the openings again.');
  const pkg = draft.package;
  try { assertChangeable(db, contentId, pkg); } catch (err) { return { rev, openings: [], refused: refusedBy(err) }; }
  const desk = deskOf({ db, settings, contentId, pkg });
  const found = [told(desk, 'asis', pkg), ...straightIn(desk), ...resultFirst(desk).map((f) => withGreeting(desk, f))];
  let refused = found.length > 1 || line !== null ? null : NONE;
  const planned = (of) => toldPlan({ db, settings, contentId, pkg: of, version: getVersion(db, draft.baseVersionId), ...stubs });
  const openings = found.map((f) => f.opening);
  try {
    const wanted = line === null ? found.find((f) => f.opening.key === plan) : moved(desk, 'own', line);
    if (!wanted) return { rev, openings, refused };
    const full = skip ? await skipPlanned(pkg, wanted, planned) : await withPlan(pkg, wanted, planned);
    return { rev, openings: line === null ? openings.map((o) => (o.key === plan ? full : o)) : [...openings, full], refused };
  } catch (err) {
    refused = refusedBy(err);
    return { rev, openings: openings.filter((o) => o.key !== plan), refused };
  }
}
