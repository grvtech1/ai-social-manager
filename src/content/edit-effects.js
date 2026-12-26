// Pure: effects on his footage over a run of his words (`effect.set` / `effect.move` / `effect.clear`), kept in
// editSettings.effects. No effect is known here: the engine's registry reads the settings. `v`, `anchor` and `by` are made
// by the server. Every function returns a new package; no input is changed.
import { EFFECTS, UNKNOWN_EFFECT, needsHim, readEffect } from '../footage-fx/registry.js';
import { PICK_AGAIN, WORDS_CUT } from '../footage-fx/rules.js';
import { tokensOf } from '../edit/tokens.js';
import { invalid, notFound } from '../core/errors.js';
import { MAX_EFFECTS } from './package-schema.js';
import { spanState } from './caption-follow.js';
import { cleanWhy } from './edit-history.js';
import { withSetting } from './edit-controls.js';
import { STALE_WORDS, fitsWords, insideLine, isCutIn, keptLinesOf, measuredWords, wordCutsOf } from './edit-words.js';

export const effectsOf = (pkg) => pkg.editSettings?.effects ?? [];
const withEffects = (pkg, effects) => withSetting(pkg, 'effects', effects.length ? effects : null);

export function nextEffectId(effects) {
  const taken = new Set(effects.map((e) => e.id));
  for (let n = 1; ; n += 1) if (!taken.has(`fx${n}`)) return `fx${n}`;
}

/** Where the words stand: the point whose kept lines hold them all, and what the anchor keeps of them. */
function anchorOn(pkg, { takeId, firstWord, lastWord, sceneId }, takeWords) {
  if (!pkg.takePlan) throw invalid('Choose the takes first before adding an effect');
  const words = measuredWords(takeWords, firstWord, lastWord);
  const lines = keptLinesOf(pkg.takePlan, takeId).filter((l) => !sceneId || l.sceneId === sceneId);
  const scene = lines.find((l) => insideLine(words[0], l))?.sceneId;
  if (!scene || !words.every((w) => lines.some((l) => l.sceneId === scene && insideLine(w, l)))) throw invalid('An effect must sit on words inside kept sentences of one point');
  const cuts = wordCutsOf(pkg.takePlan, takeId);
  if (cuts.some((r) => !fitsWords(takeWords, r.firstWord, r.lastWord, r.from, r.to))) throw invalid(STALE_WORDS);
  if (words.every((_, k) => isCutIn(cuts)(firstWord + k))) throw invalid('An effect needs at least one word you kept');
  const heard = words.map((w) => tokensOf(w.text).join(' ')).filter(Boolean).join(' ').slice(0, 300);
  return { sceneId: scene, takeId, firstWord, lastWord, from: words[0].start, to: words.at(-1).end, heard, lead: 0, lag: 0 };
}

/** `v` and the complete settings of an effect as they are saved, or a refusal. */
function settingsOf(effect, params) {
  if (!Object.hasOwn(EFFECTS, effect)) throw invalid(UNKNOWN_EFFECT);
  const { version: v, name } = EFFECTS[effect];
  const read = readEffect({ effect, v, params });
  if (read.refuse) throw invalid(`These settings do not fit ${name}.`);
  return { v, params: read.params };
}

/** `why` is kept only for a change that was not his. */
function madeBy(author, why) {
  const reason = author === 'owner' ? null : cleanWhy(why);
  return { by: author, ...(reason ? { why: reason } : {}) };
}

function find(pkg, id, author) {
  const found = effectsOf(pkg).find((e) => e.id === id);
  if (!found) throw notFound('Effect');
  if (author !== 'owner' && found.by === 'owner') throw invalid('This effect was made by you, so it cannot be changed for you.');
  return found;
}

function assertFree(effects, item) {
  const { sceneId, takeId, firstWord, lastWord } = item.anchor;
  const same = effects.some((e) => e.id !== item.id && e.effect === item.effect && e.anchor.sceneId === sceneId && e.anchor.takeId === takeId
    && e.anchor.firstWord <= lastWord && e.anchor.lastWord >= firstWord);
  if (same) throw invalid(`These words already have ${EFFECTS[item.effect]?.name ?? 'this effect'}.`);
}

const replaced = (pkg, item) => withEffects(pkg, effectsOf(pkg).map((e) => (e.id === item.id ? item : e)));

/** Settings sent for an effect he has: merged over what it holds; another effect starts from its own defaults. */
function changeEffect(pkg, command, author) {
  if (['takeId', 'firstWord', 'lastWord', 'sceneId'].some((k) => command[k] !== undefined)) throw invalid('To put an effect on other words, move it.');
  const { why: _why, by: _by, ...current } = find(pkg, command.id, author);
  const effect = command.effect ?? current.effect;
  let kept = {};
  if (effect === current.effect) {
    const read = readEffect(current);
    if (read.refuse) throw invalid(read.refuse, 'Remove it, or update the app.');
    kept = Object.fromEntries(Object.entries(read.params).filter(([name]) => !command.reset?.includes(name)));
  }
  const item = { ...current, effect, ...settingsOf(effect, { ...kept, ...command.params }), ...madeBy(author, command.why) };
  assertFree(effectsOf(pkg), item);
  return replaced(pkg, item);
}

/** While the effects behind him are switched off none is added; one the video already has can still be changed. */
export function assertBehindOff(pkg, { id, effect }) {
  if (!needsHim(effect) || (id && needsHim(effectsOf(pkg).find((e) => e.id === id)?.effect))) return;
  throw invalid('Effects that put things behind you are switched off, so this was not added.', 'Choose another effect.');
}

/** With `id`: that effect is changed. Without: a new one on the words named. context: { takeWords, author }. */
export function setEffect(pkg, command, { takeWords, author = 'owner' } = {}) {
  if (command.id) return changeEffect(pkg, command, author);
  if (!command.effect || command.takeId === undefined || command.firstWord === undefined || command.lastWord === undefined) throw invalid('Choose an effect and the words it goes on');
  const effects = effectsOf(pkg);
  if (effects.length >= MAX_EFFECTS) throw invalid(`A video holds at most ${MAX_EFFECTS} effects`);
  const settings = settingsOf(command.effect, command.params ?? {});
  const item = { id: nextEffectId(effects), effect: command.effect, ...settings, anchor: anchorOn(pkg, command, takeWords), ...madeBy(author, command.why) };
  assertFree(effects, item);
  return withEffects(pkg, [...effects, item]);
}

/** Puts an effect on other words; its settings are not read, so one of a newer app can be moved too. */
export function moveEffect(pkg, command, { takeWords, author = 'owner' } = {}) {
  const { why: _why, ...current } = find(pkg, command.id, author);
  const item = { ...current, anchor: anchorOn(pkg, command, takeWords), by: author };
  assertFree(effectsOf(pkg), item);
  return replaced(pkg, item);
}

export function clearEffect(pkg, command, { author = 'owner' } = {}) {
  find(pkg, command.id, author);
  return withEffects(pkg, effectsOf(pkg).filter((e) => e.id !== command.id));
}

/**
 * What the Edit screen says about effects that need a look: [{ id, effect, drawn, message }]. `drawn`: false when the render
 * leaves it out. What only the joined clip can tell (no change of picture, a split part) is the planner's to say.
 */
export function effectNotes(pkg) {
  return effectsOf(pkg).flatMap((item) => {
    const note = (drawn, message) => [{ id: item.id, effect: item.effect, drawn, message }];
    const { refuse } = readEffect(item);
    if (refuse) return note(false, refuse);
    if (item.anchor.why === PICK_AGAIN) return note(false, PICK_AGAIN);
    if (spanState(pkg, item.anchor) === 'gone') return note(false, WORDS_CUT);
    return item.anchor.review ? note(true, item.anchor.why) : [];
  });
}
