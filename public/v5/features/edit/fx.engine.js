// The footage-effects engine in the page: the render's own files (GET /fx/..., src/web/api-footage-fx.js), loaded on the
// first need only, so Edit is as fast as before for a video without effects. Browser only.
const FILES = ['/fx/core/plan.js', '/fx/core/effects.js', '/fx/recipes/index.js', '/fx/runtime/index.js', '/fx/edit/spoken-numbers.js'];
let loading = null;
let failures = 0; // a browser keeps a failed import under its address, so a new try asks under a new one

export function loadEngine(load = (path) => import(path)) {
  loading ??= Promise.all(FILES.map((path) => load(failures ? `${path}?r=${failures}` : path))).then(([plan, effects, recipes, runtime, numbers]) => Object.freeze({
    planFootage: plan.planFootage,
    effects: effects.effectsFrom(recipes.RECIPES),
    recipes: recipes.RECIPES,
    createCompositor: runtime.createCompositor,
    numbersIn: numbers.numbersIn,
  })).catch((err) => { loading = null; failures += 1; throw err; });
  return loading;
}
