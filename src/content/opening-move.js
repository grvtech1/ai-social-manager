// Pure: one sentence of his goes to the start of the video (editor command `opening.use`). It leaves its point and becomes the first sentence of the
// first point; the points keep their place and their look. Sentences are named by their place ("point:sentence"), so everything that names one gets
// its new name through ONE map (namesAfter, opening.js). What stands on the words of a take (word cuts, inserts, speeds) stays where it is. The safety
// net is a dry run: the story the join would choose has to say every sentence from the same place as before, and each word as often. Else the change is
// refused, in one plain sentence.
import { scriptLines } from '../edit/lines.js';
import { wordsOf } from './spoken-opening.js';
import { tokensOf } from '../edit/tokens.js';
import { withWordCuts } from '../edit/word-cuts.js';
import { invalid, notFound } from '../core/errors.js';
import { cuesBlockEdits, cuesOf } from './caption-follow.js';
import { autoCue } from './delivery.js';
import { pageAnchors, spans } from './edit-timeline.js';
import { effectsOf } from './edit-effects.js';
import { ended, hasShot, withLineNames } from './empty-points.js';
import { firstLine, namesAfter } from './opening.js';
import { openingWords } from './opening-words.js';
import { POINT_LIMITS, RECORDING_LIMITS, cueWords, motionWords } from './package-schema.js';
import { isRecordingOrigin, roleAt, waitsForFirstEdit } from './recording-package.js';
import { isLeftOut, storyOf } from './story-plan.js';

const EPS = 0.001;
const SAME_TIME = 0.02; // s: the dry run may round a time, never move it
const MIN_POINTS = 3; // of a script
const MAX_CLAIMS = 5; // of a point (package-schema.js)
const HOOK_WHY = 'The first thing you say in this video';
const OF_THE_HOOK = ['hook_angle', 'hook_style']; // experiments about the hook that was written

/** Why a sentence cannot open the video: a code for the page and the sentence he reads. */
export const REFUSED = Object.freeze({
  firstEdit: 'Your first edit comes first. The app makes it from your recording, then you can change the opening.',
  first: 'This sentence opens your video already.',
  cut: 'This sentence is cut. Put it back first, then it can open the video.',
  missing: 'This sentence is in no take. Record it first.',
  unheard: 'Nobody could understand these words, so they cannot open the video.',
  unclear: 'This sentence was not heard clearly enough to move it.',
  stale: 'The script changed after the takes were chosen. Choose the takes again first.',
  picture: 'This is the only sentence of a part that has its own picture or role. Choose a sentence of another part.',
  parts: 'This sentence is a part of its own, and your video needs at least three parts. Choose another sentence.',
  alone: 'The other sentences of this part are cut. Put one of them back first.',
  card: 'A card, a page or a pop-up waits for a word of this sentence. Change it first, or choose another sentence.',
  moves: 'A card moves at set times in one of these parts. Clear its moves first.',
  captions: 'Some captions have times you set by hand. Reset those times first, then change the opening.',
  insert: 'Something you put over the words runs past this sentence. Make it shorter or take it off first.',
  speed: 'A part with its own speed runs past this sentence. Set it back to normal speed first.',
  effect: 'An effect runs past this sentence. Move it or take it off first.',
  caption: 'A caption you made runs past this sentence. Change that caption first.',
  long: 'The first part of the video would get too long with this sentence. Choose a shorter one.',
  facts: 'The first part of the video would hold too many facts with this sentence. Choose another one.',
  place: 'This sentence cannot be taken out of its place cleanly. Choose another one.',
  none: 'This opening does not fit this video any more. Look at the openings again.',
});
export const refuse = (code) => invalid(REFUSED[code], { opening: code });

const keptIn = (pkg, sceneId) => pkg.takePlan.lines.filter((l) => l.sceneId === sceneId && l.status === 'kept');

// ---- what does not go with a sentence ----

/** The words of its narration that the cards, the page and the pop-ups of a point wait for. */
const waitedFor = ({ beats, broll }) => [
  ...(beats ?? []).map((b) => b.word),
  ...(broll?.kind === 'motion' ? motionWords(broll.motion).map((w) => w.word) : []),
  ...(broll?.kind === 'page' ? pageAnchors(broll.page) : []),
];
const says = (text, phrase) => { const said = new Set(cueWords(text).split(' ')); return cueWords(phrase).split(' ').every((w) => said.has(w)); };

/** Whether a stretch of a take holds words of the sentence and also words outside it. */
const runsPast = (line) => ({ takeId, from, to }) => takeId === line.takeId && to > line.start + EPS && from < line.end - EPS && !(from >= line.start - EPS && to <= line.end + EPS);

function assertStandsAlone(pkg, line) {
  const past = runsPast(line);
  if ((pkg.editSettings?.inserts ?? []).some(past)) throw refuse('insert');
  if ((pkg.takePlan.speedRanges ?? []).some(past)) throw refuse('speed');
  if (effectsOf(pkg).some((e) => past(e.anchor))) throw refuse('effect');
  if (cuesOf(pkg).some((c) => c.anchor && past(c.anchor))) throw refuse('caption');
}

/** The sentence, when it may go first as far as the package tells. */
function movable(pkg, lineId) {
  const line = pkg.takePlan.lines.find((l) => l.id === lineId);
  if (!line) throw notFound('This sentence');
  if (pkg.takePlan.marks?.some((m) => m.lineId === lineId && m.ask === 'unheard')) throw refuse('unheard');
  if (line.status === 'dropped' || isLeftOut(line.decision)) throw refuse('cut');
  if (line.status !== 'kept' || !line.takeId) throw refuse('missing');
  if (line === firstLine(pkg)) throw refuse('first');
  if (cuesBlockEdits(pkg) || pkg.editSettings?.captionOverride?.length) throw refuse('captions');
  assertStandsAlone(pkg, line);
  const [opening, from] = [pkg.scenes[0], pkg.scenes.find((s) => s.id === line.sceneId)];
  const [there, rest] = [waitedFor(from), without(from, line.id)];
  if ([...waitedFor(opening), ...there].some((word) => says(line.text, word)) || (from !== opening && there.some((word) => !says(rest, word)))) throw refuse('card');
  if ((pkg.editSettings?.transforms ?? []).some((t) => [opening.id, from.id].includes(t.sceneId) && t.keyframes.length)) throw refuse('moves');
  if (from !== opening && keptIn(pkg, from.id).length === 1) assertPointMayGo(pkg, from);
  return line;
}

/** A point that has nothing left to say leaves the video: not with a picture or a role of its own, and a script keeps three. */
function assertPointMayGo(pkg, scene) {
  const recording = isRecordingOrigin(pkg);
  if (hasShot(pkg, scene) || (!recording && ['takeaway', 'cta'].includes(scene.role))) throw refuse('picture');
  if (recording) return;
  if (pkg.scenes.length <= MIN_POINTS) throw refuse('parts');
  if (pkg.takePlan.lines.some((l) => l.sceneId === scene.id && l.status !== 'kept')) throw refuse('alone');
}

// ---- the points ----

const worded = (scene, narration) => ({ ...scene, narration, ...(scene.delivery ? { delivery: { ...scene.delivery, cue: autoCue(narration) } } : {}) });

/** The narration of a point without one of its sentences. */
function without(scene, lineId) {
  const at = spans(scene).find((s) => s.id === lineId);
  if (!at) throw refuse('stale');
  return `${scene.narration.slice(0, at.from).trimEnd()} ${scene.narration.slice(at.to).trimStart()}`.trim();
}

/** The points with the sentence at the start of the first one. A point it was alone in is gone. */
function pointsAfter(pkg, line) {
  const [opening, ...others] = pkg.scenes;
  const from = pkg.scenes.find((s) => s.id === line.sceneId);
  const rest = without(from, line.id);
  if (from === opening) return [worded(opening, `${ended(line.text)} ${rest}`), ...others];
  const claimIds = [...new Set([...opening.claimIds, ...from.claimIds])];
  if (claimIds.length > MAX_CLAIMS) throw refuse('facts');
  const scenes = [{ ...worded(opening, `${ended(line.text)} ${opening.narration}`), claimIds }, ...others.flatMap((s) => (s !== from ? [s] : rest ? [worded(s, rest)] : []))];
  return rest || !isRecordingOrigin(pkg) ? scenes : scenes.map((s, i) => ({ ...s, role: roleAt(i, scenes.length) }));
}

function assertFits(pkg, { narration, delivery }) {
  const limits = isRecordingOrigin(pkg) ? RECORDING_LIMITS : POINT_LIMITS;
  if (narration.length > limits.narration || (delivery?.cue?.length ?? 0) > limits.cue) throw refuse('long');
}

// ---- the dry run ----

/** The words a story plays, each as "take word", in no order. */
function playedWords(story, plan, takes) {
  const wordsOf = Object.fromEntries(takes.map((t) => [t.id, t.words]));
  return withWordCuts(story, plan.wordCuts, wordsOf).pieces.flatMap((p) => wordsOf[p.takeId].flatMap((w, i) => {
    const at = (w.start + w.end) / 2;
    return at > p.start && at < p.end && !p.cutouts.some((c) => at > c.start && at < c.end) ? [`${p.takeId} ${i}`] : [];
  })).sort();
}

/** The join says what it said: every sentence kept from the same place, none new and none lost, and each word as often as before. */
function assertSameStory(before, after, nameOf) {
  const now = new Map(after.story.lines.map((l) => [l.id, l]));
  const near = (a, b) => Math.abs(a - b) <= SAME_TIME;
  const same = before.story.lines.every((l) => {
    const line = now.get(nameOf(l.id));
    return line?.status === l.status && (l.status !== 'kept' || (line.takeId === l.takeId && near(line.start, l.start) && near(line.end, l.end)));
  });
  if (!same || before.words.join() !== after.words.join()) throw refuse('place');
}

/** Every kept sentence held where it is said now. One "kept by its place" has no words of its own to hold it by (src/edit/choose.js). */
function heldChoices(plan, story, nameOf) {
  const his = new Set((plan.lineChoices ?? []).map((c) => c.lineId));
  const held = story.lines.filter((l) => l.status === 'kept' && l.coverage > 0 && l.end > l.start && !his.has(l.id));
  return [...(plan.lineChoices ?? []).map((c) => ({ ...c, lineId: nameOf(c.lineId) })), ...held.map((l) => ({ lineId: nameOf(l.id), takeId: l.takeId, start: l.start, end: l.end }))];
}

/** His captions and effects on the sentence go to the first point with it: they are drawn on the point their anchor names. */
function withAnchors(pkg, line, opening) {
  const mine = ({ anchor: a }) => a?.takeId === line.takeId && a.sceneId === line.sceneId && a.from >= line.start - EPS && a.to <= line.end + EPS;
  const moved = (list) => list.map((x) => (mine(x) ? { ...x, anchor: { ...x.anchor, sceneId: opening } } : x));
  const { captions, effects } = pkg.editSettings ?? {};
  if (!captions?.cues && !effects) return pkg;
  return { ...pkg, editSettings: { ...pkg.editSettings, ...(captions?.cues ? { captions: { ...captions, cues: moved(captions.cues) } } : {}), ...(effects ? { effects: moved(effects) } : {}) } };
}

/** The short version does not leave out what opens the video: "Short" would cut his new opening. */
function withoutShort(plan, lineId) {
  const { short, ...rest } = plan;
  const out = short?.out?.filter((o) => o.lineId !== lineId);
  if (!out || out.length === short.out.length) return plan;
  return out.length ? { ...rest, short: { ...short, out } } : rest;
}

/** The plan's sentences under their new names, in the order of the script. */
function linesAfter(lines, scenes, nameOf) {
  const old = new Map(lines.map((l) => [nameOf(l.id), l]));
  const script = scriptLines({ scenes });
  const same = (a, b) => tokensOf(a).join(' ') === tokensOf(b).join(' ');
  if (script.length !== lines.length || !script.every((s) => old.has(s.id) && same(old.get(s.id).text, s.text))) throw refuse('stale');
  return script.map(({ id, sceneId, text }) => ({ ...old.get(id), id, sceneId, text }));
}

/**
 * The package with the sentence `lineId` first. takes: every heard take as the join reads it, [{ id, words, exclude, marked }]. The points' own
 * lists (storyboard, cards, notes) are for the caller to put in order (followScenes, edit-project.js).
 */
export function moveToFront(pkg, lineId, takes) {
  const line = movable(pkg, lineId);
  const before = storyOf(pkg, takes);
  const said = before.lines.find((l) => l.id === lineId);
  if (said?.status !== 'kept') throw refuse('missing');
  if (!(said.coverage > 0)) throw refuse('unclear');
  const nameOf = namesAfter(pkg, lineId);
  const scenes = pointsAfter(pkg, line);
  assertFits(pkg, scenes[0]);
  const lines = linesAfter(pkg.takePlan.lines, scenes, nameOf);
  const named = withLineNames(withAnchors(pkg, line, scenes[0].id), nameOf);
  const gone = !scenes.some((s) => s.id === line.sceneId);
  const next = {
    ...named, scenes,
    ...(gone && pkg.sourceCards ? { sourceCards: pkg.sourceCards.map((c) => (c.sceneId === line.sceneId ? { ...c, sceneId: scenes[0].id } : c)) } : {}),
    takePlan: { ...withoutShort(named.takePlan, nameOf(lineId)), lines, lineChoices: heldChoices(pkg.takePlan, before, nameOf), pieces: [] },
  };
  const after = storyOf(next, takes);
  assertSameStory({ story: before, words: playedWords(before, pkg.takePlan, takes) }, { story: after, words: playedWords(after, next.takePlan, takes) }, nameOf);
  return { ...next, takePlan: { ...next.takePlan, points: after.points } };
}

/**
 * The hook of a script is what the video says first (QC hook.matches): when it was that before, it is that again. Only the chosen hook changes: what it
 * said is still in the script, and the record of his pick and an experiment about it go, as nobody hears that hook. A hook the video did not open with is
 * his own text and stays. A recording gets its hook when it is saved (withHook, empty-points.js).
 */
export function withTrueHook(before, pkg) {
  const clean = (text) => text.replace(/\s+/g, ' ').trim();
  const chosen = pkg.hooks[pkg.recommendedHook];
  const opened = keptIn(before, firstLine(before).sceneId).map((l) => l.text).join(' ');
  const { text } = firstLine(pkg);
  if (isRecordingOrigin(pkg) || text === firstLine(before).text || !clean(opened).startsWith(clean(chosen.text))) return pkg;
  const { hookChoice: _pick, ...rest } = pkg;
  // Other first words than before: the label was written for the old ones (spoken-opening.js). Undo brings both back.
  const changed = chosen.angleDropped || wordsOf(text).join(' ') !== wordsOf(firstLine(before).text).join(' ');
  const hook = { text: openingWords(text), angle: chosen.angle, rationale: HOOK_WHY, ...(changed ? { angleDropped: true } : {}) };
  return { ...rest, hooks: pkg.hooks.map((h, i) => (i === pkg.recommendedHook ? hook : h)), experiment: OF_THE_HOOK.includes(pkg.experiment?.variable) ? null : pkg.experiment };
}

/** Before any opening is worked out: the first edit has to be there. */
export function assertEdited(pkg) {
  if (waitsForFirstEdit(pkg)) throw refuse('firstEdit');
}
