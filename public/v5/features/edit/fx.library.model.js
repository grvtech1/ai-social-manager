// The library of the effects panel: every recipe, and for the ones that cannot sit on the chosen words, why (the planner
// is asked with the effect added) and the place it names instead. Also the draft's effects with a candidate or with
// values he is still moving, as the live picture draws them. Pure: the engine is handed in.
import { FX, fill } from '../../strings/en.effects.js';
import { addCommand, limitReason, nameOf, saidOf, targetOf, wordsText } from './fx.model.js';
import { previewPlan, wordAtFrame } from './fx.plan.model.js';
import { MARKS, ownPage } from './fx.page.from.js';

export const CANDIDATE = 'fxnew';
const CLOSE_UP = 'fxpage'; // the close-up that comes along with a new line or circle

/** The stored effect an "add" would make, under an id no draft effect has. */
export function candidateOf(engine, doc, effect, target, params = null) {
  const own = addCommand(doc, effect, target, params).params;
  const { takeId, firstWord, lastWord, sceneId } = target;
  const def = engine.effects[effect];
  return { id: CANDIDATE, effect, v: def.version, params: { ...def.defaults, ...own }, anchor: { takeId, sceneId, firstWord, lastWord, lead: 0, lag: 0 } };
}

/** The draft's effects, with his unsent values ({ id: { name: value } }) on top. */
export const withLocal = (effects, local) => effects.map((e) => (local[e.id] ? { ...e, params: { ...e.params, ...local[e.id] } } : e));

/**
 * The word at the nearest change of picture where the effect really is drawn, or null. The planner names the nearest one,
 * also when it would refuse the effect there (the opening title is on it).
 */
function placeFor(engine, input, effects, id, plan, nearest) {
  const { doc, pkg } = input;
  const cuts = [...plan.clip.cuts].sort((a, b) => Math.abs(a - nearest) - Math.abs(b - nearest));
  for (const word of new Set(cuts.map((cut) => wordAtFrame(plan, cut)))) {
    const target = targetOf(doc, pkg, { from: word, to: word });
    if (target.error || limitReason(doc, pkg, id, target)) continue;
    const there = previewPlan(engine, input, [...effects, candidateOf(engine, doc, id, target)]);
    if (!there.notes.some((n) => n.id === CANDIDATE && !n.drawn)) return word;
  }
  return null;
}

const leftOut = (plan) => plan.notes.filter((n) => !n.drawn).map((n) => n.id);

/** Why adding the candidate of `plan` would leave one of his effects out of the video, or ''. `out`: what is out already. */
function knocked(doc, effects, plan, out) {
  const lost = plan.notes.find((n) => n.id !== CANDIDATE && !n.drawn && !out.has(n.id));
  const other = lost && effects.find((e) => e.id === lost.id);
  return other ? fill(FX.knocks, { name: nameOf(other.effect), words: wordsText(doc, other.anchor.firstWord, other.anchor.lastWord) }) : '';
}

/**
 * What one press puts on the words: { made: [candidate], plan (with them), why }. A line or a circle is drawn on a close-up of
 * its web page: where none is up there, the close-up comes along. `why`: what stands in the way of that, or ''.
 */
export function pressOf(engine, input, effects, effect, target, params = null) {
  const own = candidateOf(engine, input.doc, effect, target, params);
  const plan = previewPlan(engine, input, [...effects, own]);
  if (!MARKS.has(effect) || !leftOut(plan).includes(CANDIDATE)) return { made: [own], plan, why: '' };
  const made = [{ ...candidateOf(engine, input.doc, 'page', target, params?.from ? { from: params.from } : null), id: CLOSE_UP }, own];
  const both = previewPlan(engine, input, [...effects, ...made]);
  const out = both.notes.find((n) => !n.drawn && made.some((e) => e.id === n.id));
  const limit = limitReason(input.doc, input.pkg, 'page', target, made.length);
  const why = limit && limit !== FX.full ? FX.web.otherUp : limit || (out ? saidOf(out.effect, out.message) : '');
  return why ? { made: [own], plan, why } : { made, plan: both, why };
}

/**
 * The same for an add that is not a card of the library (a saved look, "Copy here", "Use that place", the page he just gave):
 * { made, why (why nothing may be added, or ''), asks (all it lacks is a web page) }.
 */
export function addOf(engine, input, effects, effect, target, params = null) {
  const { made, plan, why } = pressOf(engine, input, effects, effect, target, params);
  const note = plan.notes.find((n) => n.id === CANDIDATE && !n.drawn);
  return { made, why: why || (note ? '' : knocked(input.doc, effects, plan, outOf(engine, input, effects))), asks: note?.message === FX.pageNone };
}

/** What the video leaves out already: a new effect may not add to it. */
export const outOf = (engine, input, effects) => new Set(leftOut(previewPlan(engine, input, effects)));

/** A close-up with a page of its own stands on some of these words: a line or a circle can mark words on it. */
export const pagesUp = (effects, { takeId, sceneId, firstWord, lastWord }) => effects.filter((e) => (e.effect === 'page' || e.effect === 'wallpage')
  && ownPage(e) && e.anchor.takeId === takeId && e.anchor.sceneId === sceneId && e.anchor.firstWord <= lastWord && e.anchor.lastWord >= firstWord).map(ownPage);

/**
 * { id, pack, reason: '' | why, place: word number | null, asks?, up? } of one recipe for the words `target`. `asks`: all it
 * lacks is a web page, so it is added by giving one; `up`: a page is up on these words already. `out`: outOf().
 */
export function libraryItem(engine, input, effects, target, recipe, out) {
  const { id, pack } = recipe;
  const { doc, pkg } = input;
  const item = { id, pack, reason: '', place: null };
  if (!target) return { ...item, reason: FX.pick };
  const limit = limitReason(doc, pkg, id, target);
  if (limit) return { ...item, reason: limit };
  const { plan, why } = pressOf(engine, input, effects, id, target);
  const note = plan.notes.find((n) => n.id === CANDIDATE && !n.drawn);
  if (!note) return { ...item, reason: knocked(doc, effects, plan, out) };
  if (note.message === FX.pageNone) return { ...item, reason: note.message, asks: true, ...(MARKS.has(id) && pagesUp(effects, target).length ? { up: true } : {}) };
  const place = Number.isInteger(note.nearestCut) ? placeFor(engine, input, effects, id, plan, note.nearestCut) : null;
  return { ...item, reason: why || saidOf(id, note.message), place };
}

/** The recipes the library offers: one that needs him only while the app puts things behind him. */
export const offered = (engine, settings) => Object.values(engine.recipes).filter((recipe) => !recipe.needs?.includes('him') || settings?.production?.footageHim);

/** His saved looks, without those of an effect behind him while such effects are switched off. */
export const offeredLooks = (looks, engine, settings) => looks.filter((l) => settings?.production?.footageHim || !engine.recipes[l.effect]?.needs?.includes('him'));

/** The item of every offered recipe, in recipe order. */
export function libraryItems(engine, input, effects, target) {
  const out = target ? outOf(engine, input, effects) : new Set();
  return offered(engine, input.settings).map((recipe) => libraryItem(engine, input, effects, target, recipe, out));
}
