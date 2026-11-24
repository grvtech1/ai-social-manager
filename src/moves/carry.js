// Carry an effects timeline from one version to the next. Pure: no I/O, no clock, no randomness; no argument is changed.
//
// carryTimeline(timeline, { oldWords, newWords, oldPackage, newPackage }) -> { timeline, status, changes, recheck, picturesChanged, estimated }
//   timeline    { status, moves, ... } as stored for the old version; each move anchors on { phrase, wordIdx }.
//   oldWords    the spoken words the anchors were made against: [{ idx, text }].
//   newWords    the spoken words of the new cut, ONLY when they are known exactly (its own render). Without them the
//               words are estimated from the script of newPackage, and an estimate can never keep a timeline approved.
//   changes     one per move, in order: { moveUid, kind, old, new }
//                 kept       the phrase is at the same word index, or the words did not change at all
//                 moved      the phrase occurs exactly once, somewhere else: the anchor follows it
//                 dropped    the phrase is not in the new cut: the move stays in the timeline, its anchor untouched
//                 ambiguous  the phrase occurs more than once (none at the old place), or the anchor is unreadable: untouched
//   status      'approved' only when it was approved, the words are exact, every move is kept and the pictures are the same
//               (compositionKey: a point turned to a cutaway or half screen, footage or a card added or removed, the presenter
//               layout); else 'draft'.
//   recheck     it was approved and is not any more: the owner must look and approve again.
//   picturesChanged  the pictures differ (both packages known); estimated  the counts come from the script, not a render.
// Matching is exact and whole: every word of the phrase, in order, on consecutive idx, compared with the render's own
// normaliseWord. There is no fuzzy search and no guess.
import { canonicalJson } from '../core/util.js';
import { normaliseWord } from './normalise.js';

// A take plan's own pace and time stamps do not change which words are spoken.
const NOT_SPEECH = new Set(['madeAt', 'by', 'speed', 'pauseScale', 'pauseScales']);
const KINDS = ['kept', 'moved', 'dropped', 'ambiguous'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const narrationOf = (scene) => String(scene?.narration ?? scene?.text ?? '');

/** The words of a package's script, one list over all points, idx 0.. in order: the estimate when nothing was rendered. */
export function wordsFromPackage(pkg) {
  const words = [];
  for (const scene of Array.isArray(pkg?.scenes) ? pkg.scenes : []) {
    for (const text of narrationOf(scene).split(/\s+/).filter(Boolean)) words.push({ idx: words.length, text });
  }
  return words;
}

/**
 * What decides the spoken words of a package: the script, the take plan without its pace and time stamps, the presenter
 * mode, and the presenter clip itself when there is no take plan (with one, the clip is only the plan joined: Apply swaps
 * in the joined clip of the same plan). Null when the package is unreadable.
 */
export function speechKey(pkg) {
  if (!isObject(pkg)) return null;
  const plan = isObject(pkg.takePlan) ? Object.fromEntries(Object.entries(pkg.takePlan).filter(([k]) => !NOT_SPEECH.has(k))) : null;
  const scenes = Array.isArray(pkg.scenes) ? pkg.scenes.map(narrationOf) : null;
  return canonicalJson({ scenes, plan, presenter: [pkg.presenter?.mode ?? null, plan ? null : pkg.presenter?.assetId ?? null] });
}

// What a point puts on screen besides his face: how it is laid out (face / half screen / cutaway), the card or picture it
// shows, and its footage or motion card, each by kind and file. Text of a card, pop-ups, captions and style are not here.
const pictureOf = (scene) => ({
  layout: scene?.layout ?? null,
  shot: scene?.shot ?? null,
  visual: [scene?.visual?.type ?? null, scene?.visual?.assetId ?? null],
  broll: scene?.broll ? [scene.broll.kind ?? null, scene.broll.assetId ?? null, scene.broll.motion?.type ?? null] : null,
});

/**
 * What decides the PICTURES of a package, the part of the render that says where an effect may be drawn: for every point its
 * layout, shot, card/picture and footage (pictureOf), and the presenter's layout and which half is on top. The words are
 * speechKey's. A style, pace, pause, caption or cutout-look change is not in it. Null when the package is unreadable.
 */
export function compositionKey(pkg) {
  if (!isObject(pkg)) return null;
  const scenes = Array.isArray(pkg.scenes) ? pkg.scenes.map(pictureOf) : null;
  return canonicalJson({ scenes, presenter: [pkg.presenter?.layout ?? null, pkg.presenter?.splitOrder ?? null] });
}

/** How many changes of each kind. */
export function countChanges(changes) {
  const list = Array.isArray(changes) ? changes : [];
  return Object.fromEntries(KINDS.map((kind) => [kind, list.filter((c) => c?.kind === kind).length]));
}

/** Words as { idx, text } with the text normalised; a word without an idx takes its place in the list. */
function normalised(words) {
  if (!Array.isArray(words)) return [];
  return words.map((w, i) => ({ idx: Number.isInteger(w?.idx) ? w.idx : i, text: normaliseWord(typeof w === 'string' ? w : w?.text) }));
}

const sameWords = (a, b) => canonicalJson(normalised(a)) === canonicalJson(normalised(b));

/** The idx where the phrase starts, for each place it occurs whole, in order, on consecutive idx. */
function occurrences(list, tokens) {
  const found = [];
  for (let p = 0; p + tokens.length <= list.length; p += 1) {
    if (tokens.every((token, j) => list[p + j].idx === list[p].idx + j && list[p + j].text === token)) found.push(list[p].idx);
  }
  return found;
}

const phraseTokens = (phrase) => String(phrase ?? '').split(/\s+/).map(normaliseWord).filter(Boolean);

function classify(move, list) {
  const anchor = isObject(move?.anchor) ? move.anchor : null;
  const tokens = phraseTokens(anchor?.phrase);
  if (!anchor || !Number.isInteger(anchor.wordIdx) || tokens.length === 0) return { kind: 'ambiguous', at: null };
  const found = occurrences(list, tokens);
  if (found.includes(anchor.wordIdx)) return { kind: 'kept', at: anchor.wordIdx };
  if (found.length === 1) return { kind: 'moved', at: found[0] };
  return { kind: found.length ? 'ambiguous' : 'dropped', at: null };
}

const place = (anchor, wordIdx) => (isObject(anchor) ? { wordIdx: Number.isInteger(wordIdx) ? wordIdx : null, phrase: typeof anchor.phrase === 'string' ? anchor.phrase : null } : null);

/** One move carried: its copy (anchor followed where it moved) and the change that says what happened. */
function carryMove(move, list, unchanged) {
  const { kind, at } = unchanged ? { kind: 'kept', at: move?.anchor?.wordIdx } : classify(move, list);
  const anchor = isObject(move?.anchor) ? move.anchor : null;
  const copy = isObject(move) ? { ...move, ...(anchor ? { anchor: { ...anchor, ...(kind === 'moved' ? { wordIdx: at } : {}) } } : {}) } : move;
  const change = { moveUid: typeof move?.uid === 'string' ? move.uid : null, kind, old: place(anchor, anchor?.wordIdx), new: kind === 'kept' || kind === 'moved' ? place(anchor, at) : null };
  return { copy, change };
}

export function carryTimeline(timeline, { oldWords, newWords, oldPackage, newPackage } = {}) {
  const source = isObject(timeline) ? timeline : {};
  const moves = Array.isArray(source.moves) ? source.moves : [];
  const key = speechKey(oldPackage);
  const exactWords = Array.isArray(newWords) && newWords.length > 0;
  const unchanged = (key !== null && key === speechKey(newPackage)) || (exactWords && Array.isArray(oldWords) && sameWords(oldWords, newWords));
  const list = unchanged ? [] : normalised(exactWords ? newWords : wordsFromPackage(newPackage));
  const carried = moves.map((move) => carryMove(move, list, unchanged));
  const changes = carried.map((c) => c.change);
  const wasApproved = source.status === 'approved';
  const picturesChanged = compositionKey(oldPackage) !== compositionKey(newPackage);
  const status = wasApproved && !picturesChanged && (unchanged || exactWords) && changes.every((c) => c.kind === 'kept') ? 'approved' : 'draft';
  return { timeline: { ...source, moves: carried.map((c) => c.copy), status }, status, changes, recheck: wasApproved && status === 'draft', picturesChanged, estimated: !unchanged && !exactWords };
}
