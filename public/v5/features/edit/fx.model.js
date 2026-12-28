// Effects on the Edit screen: what the draft holds, which words an effect sits on and the editor command a press sends
// (effect.set / effect.move / effect.clear, src/content/edit-effects.js; the server checks every command again). Pure.
import { FX, fill } from '../../strings/en.effects.js';

export const MOST = 12; // src/content/package-schema.js MAX_EFFECTS

/** The draft's effects on this take, their words kept inside the take (a retake can leave old numbers behind). */
export function effectsOfDoc(pkg, takeId, wordCount) {
  const inside = (i) => Math.max(0, Math.min(wordCount - 1, i));
  if (!wordCount) return [];
  return (pkg?.editSettings?.effects ?? []).filter((e) => e.anchor?.takeId === takeId)
    .map((e) => ({ id: e.id, effect: e.effect, v: e.v, params: e.params ?? {}, fromWord: inside(e.anchor.firstWord), toWord: inside(e.anchor.lastWord) }));
}

/** The draft's effects whose words are on another recording: this screen has no words for them. */
export const elsewhereOfDoc = (pkg, takeId) => (pkg?.editSettings?.effects ?? []).filter((e) => e.anchor?.takeId !== takeId)
  .map((e) => ({ id: e.id, effect: e.effect, v: e.v, params: e.params ?? {}, heard: e.anchor?.heard ?? '' }));

/** A planner's sentence as this screen says it; some name another effect, so each effect may have its own words. */
export const saidOf = (effect, message) => FX.reasonsFor[effect]?.[message] ?? FX.reasons[message] ?? message;

/** The notes Edit shows: the planner's "left out" for the draft as it is now wins over an older note of the server. */
export function mergeNotes(server, planned) {
  const said = (n) => ({ ...n, message: saidOf(n.effect, n.message) });
  const left = planned.filter((n) => !n.drawn);
  return [...server.filter((n) => !left.some((l) => l.id === n.id)), ...left].map(said);
}

export const nameOf = (effect) => FX.effects[effect]?.name ?? FX.newer;

/** "Zoom in, medium": the name, and the size when it has one. */
export function labelOf({ effect, params }) {
  const size = FX.controls.size.options[params?.size];
  return size ? `${nameOf(effect)}, ${size.toLowerCase()}` : nameOf(effect);
}

/** The words of an effect (or of a chosen range) as they play: cut words left out. */
export const wordsText = (doc, from, to) => doc.words.slice(from, to + 1).filter((w) => !w.cut).map((w) => w.text).join(' ');

export const effectsOnLine = (doc, line) => doc.effects.filter((e) => line.words.some((i) => i >= e.fromWord && i <= e.toWord));

const planLine = (pkg, id) => (pkg?.takePlan?.lines ?? []).find((l) => l.id === id);
export const sceneOfWord = (doc, pkg, i) => planLine(pkg, doc.lines[doc.words[i]?.line]?.id)?.sceneId ?? null;

const usable = (doc, i) => doc.lines[doc.words[i]?.line]?.kind === 'kept' && !doc.words[i].est;

/**
 * The words of a range an effect can sit on: { takeId, firstWord, lastWord, sceneId }, or { error } when none is kept or
 * they belong to more than one point. Ends that are cut or unused are left off.
 */
export function targetOf(doc, pkg, { from, to }) {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  const kept = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).filter((i) => usable(doc, i) && !doc.words[i].cut);
  if (!kept.length) return { error: FX.pick };
  const [firstWord, lastWord] = [kept[0], kept.at(-1)];
  const sceneId = sceneOfWord(doc, pkg, firstWord);
  const inOne = Array.from({ length: lastWord - firstWord + 1 }, (_, k) => firstWord + k)
    .every((i) => usable(doc, i) && sceneOfWord(doc, pkg, i) === sceneId);
  return sceneId && inOne ? { takeId: doc.takeId, firstWord, lastWord, sceneId } : { error: FX.pick };
}

/** The whole sentence k as a target. */
export const lineTarget = (doc, pkg, k) => targetOf(doc, pkg, { from: doc.lines[k].words[0], to: doc.lines[k].words.at(-1) });

/** The next kept word from i in direction dir (1 or -1), or null. */
function nextWord(doc, i, dir) {
  for (let j = i + dir; j >= 0 && j < doc.words.length; j += dir) if (usable(doc, j) && !doc.words[j].cut) return j;
  return null;
}

/** An effect one kept word earlier or later: the new target, or null when there is no room. */
export function shifted(doc, pkg, item, dir) {
  const from = nextWord(doc, item.fromWord, dir);
  const to = nextWord(doc, item.toWord, dir);
  if (from === null || to === null) return null;
  const target = targetOf(doc, pkg, { from, to });
  return target.error ? null : target;
}

/** What the caption shows on a word: his own spelling where he corrected it, '' where it shows nothing new (doc.model.js `shown`). */
export const shownText = (word) => word.shown ?? word.text;

/** The word a new stamp or word on the wall prints: the longest word the caption shows on the target, in English letters and numbers, at most 14. */
export function stampWord(doc, { firstWord, lastWord }) {
  const kept = (from, to) => doc.words.slice(from, to).filter((w) => !w.cut).map(shownText).filter(Boolean);
  const said = kept(firstWord, lastWord + 1);
  const clean = (said.length ? said : kept(0, firstWord).slice(-1)).flatMap((text) => text.split(' ')) // a longer word of the caption may still be on
    .map((text) => text.replace(/[^A-Za-z0-9%₹+]/g, '')).sort((a, b) => b.length - a.length)[0] ?? '';
  return clean.slice(0, 14).toUpperCase();
}

const at = ({ takeId, firstWord, lastWord }) => ({ takeId, firstWord, lastWord });

/** A new effect on the target. `params`: what he chose already (a saved look, or a copy). */
export function addCommand(doc, effect, target, params = null) {
  const own = (effect === 'stamp' || effect === 'wallword') && !params?.word ? { ...params, word: stampWord(doc, target) } : params;
  return { type: 'effect.set', effect, ...at(target), ...(own && Object.keys(own).length ? { params: own } : {}) };
}

export const changeCommand = (id, params) => ({ type: 'effect.set', id, params });
export const resetCommand = (id, names) => ({ type: 'effect.set', id, reset: names });
export const moveCommand = (id, target) => ({ type: 'effect.move', id, ...at(target) });
export const removeCommand = (id) => ({ type: 'effect.clear', id });

/** The server's note about one effect ({ id, drawn, message }), or null. A note about a removed effect names nothing. */
export const noteFor = (notes, id) => notes.find((n) => n.id === id) ?? null;

/** Why this effect cannot be added here by the app's own limits (the planner knows the rest), or ''. `adding`: how many the press adds. */
export function limitReason(doc, pkg, effect, target, adding = 1) {
  const all = pkg?.editSettings?.effects ?? [];
  const same = all.some((e) => e.effect === effect && e.anchor.takeId === target.takeId && e.anchor.sceneId === target.sceneId
    && e.anchor.firstWord <= target.lastWord && e.anchor.lastWord >= target.firstWord);
  if (same) return fill(FX.same, { name: nameOf(effect) });
  return all.length + adding > MOST ? FX.full : '';
}
