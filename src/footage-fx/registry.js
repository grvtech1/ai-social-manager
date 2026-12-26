// The list of effects, from the recipes. The app's data layer knows no effect: it asks here to read the settings of one.
import { readEffect as read } from './core/controls.js';
import { effectsFrom } from './core/effects.js';
import { RECIPES } from './recipes/index.js';

export const EFFECTS = effectsFrom(RECIPES);
export const EFFECT_IDS = Object.freeze(Object.keys(EFFECTS));

/** True for an effect that puts something behind him, so it needs him cut out. */
export const needsHim = (id, effects = EFFECTS) => Boolean(effects[id]?.recipe.needs.includes('him'));

export { UNKNOWN_EFFECT } from './core/controls.js';
export const readEffect = (item, effects = EFFECTS) => read(item, effects);
