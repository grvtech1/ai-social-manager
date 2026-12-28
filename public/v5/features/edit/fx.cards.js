// The library's answers for the words, the effects and the clock as they are, kept until one of them changes. The first plans of a
// session are slow (the planner's code is still cold), so warm() works them out one effect per task before the cards
// are drawn.
import { libraryItem, offered, outOf } from './fx.library.model.js';

export function createCards({ win }) {
  let kept = { key: null, clock: null, out: null, items: new Map() };

  function one(engine, input, effects, target, recipe) {
    const { pkg, settings, doc, clock, place, pageData, pageFailed } = input;
    const key = JSON.stringify([pkg, settings, doc.takeId, place, Object.keys(pageData), [...pageFailed], effects, target]);
    if (key !== kept.key || clock !== kept.clock) kept = { key, clock, out: target ? outOf(engine, input, effects) : new Set(), items: new Map() };
    if (!kept.items.has(recipe.id)) kept.items.set(recipe.id, libraryItem(engine, input, effects, target, recipe, kept.out));
    return kept.items.get(recipe.id);
  }

  return Object.freeze({
    /** What libraryItems() answers. */
    items: (engine, input, effects, target) => offered(engine, input.settings).map((recipe) => one(engine, input, effects, target, recipe)),
    /**
     * One card per task, then done(). now(): { engine, input, effects, target } as they are in that task, or null when
     * there is nothing left to work out for.
     */
    warm(now, done) {
      let next = 0;
      const step = () => {
        const at = now();
        const recipe = at && offered(at.engine, at.input.settings)[next];
        next += 1;
        if (!recipe) { done(); return; }
        one(at.engine, at.input, at.effects, at.target, recipe);
        win.setTimeout(step, 0);
      };
      step();
    },
  });
}
