// The footage-effects engine in the page: the render's own files (GET /fx/..., src/web/api-footage-fx.js), loaded on the
// first need only, so Edit is as fast as before for a video without effects. Browser only.
const FILES = ['/fx/core/plan.js', '/fx/core/effects.js', '/fx/recipes/index.js', '/fx/runtime/index.js'];
let loading = null;

export function loadEngine(load = (path) => import(path)) {
  loading ??= Promise.all(FILES.map(load)).then(([plan, effects, recipes, runtime]) => Object.freeze({
    planFootage: plan.planFootage,
    effects: effects.effectsFrom(recipes.RECIPES),
    recipes: recipes.RECIPES,
    createCompositor: runtime.createCompositor,
  })).catch((err) => { loading = null; throw err; });
  return loading;
}
