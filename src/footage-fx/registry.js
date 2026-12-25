// The list of effects, from the recipes. The app's data layer knows no effect: it asks here to read the settings of one.
import { checkControls, readEffect as read } from './core/controls.js';
import { RECIPES } from './recipes/index.js';

const effectOf = (recipe) => Object.freeze({
  id: recipe.id,
  version: recipe.v,
  name: recipe.name,
  recipe,
  /** What a new effect is saved with; every other control stays at its start until he changes it. */
  defaults: Object.freeze(Object.fromEntries(recipe.saved.map((name) => [name, recipe.controls[name].start]))),
  params: Object.freeze({ safeParse: (params) => checkControls(recipe.controls, params) }),
});

export const EFFECTS = Object.freeze(Object.fromEntries(Object.entries(RECIPES).map(([id, recipe]) => [id, effectOf(recipe)])));
export const EFFECT_IDS = Object.freeze(Object.keys(EFFECTS));

export { UNKNOWN_EFFECT } from './core/controls.js';
export const readEffect = (item, effects = EFFECTS) => read(item, effects);
