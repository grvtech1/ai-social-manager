// The library of the effects panel: every recipe, and for the ones that cannot sit on the chosen words, why (the planner
// is asked with the effect added) and the place it names instead. Also the draft's effects with a candidate or with
// values he is still moving, as the live picture draws them. Pure: the engine is handed in.
import { FX } from '../../strings/en.effects.js';
import { addCommand, limitReason } from './fx.model.js';
import { previewPlan, wordAtFrame } from './fx.plan.model.js';

export const CANDIDATE = 'fxnew';

/** The stored effect an "add" would make, under an id no draft effect has. */
export function candidateOf(engine, doc, effect, target, params = null) {
  const own = addCommand(doc, effect, target, params).params;
  const { takeId, firstWord, lastWord, sceneId } = target;
  const def = engine.effects[effect];
  return { id: CANDIDATE, effect, v: def.version, params: { ...def.defaults, ...own }, anchor: { takeId, sceneId, firstWord, lastWord, lead: 0, lag: 0 } };
}

/** The draft's effects, with his unsent values ({ id: { name: value } }) on top. */
export const withLocal = (effects, local) => effects.map((e) => (local[e.id] ? { ...e, params: { ...e.params, ...local[e.id] } } : e));

const said = (message) => FX.reasons[message] ?? message;

/** [{ id, pack, reason: '' | why, place: word number | null }] in recipe order, for the words `target`. */
export function libraryItems(engine, input, effects, target) {
  const { doc, pkg } = input;
  return Object.values(engine.recipes).map(({ id, pack }) => {
    const item = { id, pack, reason: '', place: null };
    if (!target) return { ...item, reason: FX.pick };
    const limit = limitReason(doc, pkg, id, target);
    if (limit) return { ...item, reason: limit };
    const plan = previewPlan(engine, input, [...effects, candidateOf(engine, doc, id, target)]);
    const note = plan.notes.find((n) => n.id === CANDIDATE && !n.drawn);
    if (!note) return item;
    const place = Number.isInteger(note.nearestCut) ? wordAtFrame(plan, note.nearestCut) : null;
    return { ...item, reason: said(note.message), place };
  });
}
