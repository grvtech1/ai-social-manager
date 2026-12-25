// Recipes -> the effects the planner reads. In core/ so that the Edit page can plan with the same list as the render:
// planFootage(input, effectsFrom(RECIPES)) with core/plan.js and recipes/index.js.
import { checkControls } from './controls.js';

const effectOf = (recipe) => Object.freeze({
  id: recipe.id,
  version: recipe.v,
  name: recipe.name,
  recipe,
  /** What a new effect is saved with; every other control stays at its start until he changes it. */
  defaults: Object.freeze(Object.fromEntries(recipe.saved.map((name) => [name, recipe.controls[name].start]))),
  params: Object.freeze({ safeParse: (params) => checkControls(recipe.controls, params) }),
});

export const effectsFrom = (recipes) => Object.freeze(Object.fromEntries(Object.entries(recipes).map(([id, recipe]) => [id, effectOf(recipe)])));
