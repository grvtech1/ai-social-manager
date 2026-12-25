// The list of effects. A new effect is one file in effects/ and one line here.
import whip from './effects/whip.js';
import zoom from './effects/zoom.js';

export const EFFECTS = Object.freeze({ zoom, whip });
export const EFFECT_IDS = Object.freeze(Object.keys(EFFECTS));
