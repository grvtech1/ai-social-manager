// The list of effects. A new effect is one file in effects/ and one line here. The app's data layer knows no effect: it asks
// here to read the settings of one (readEffect).
import whip from './effects/whip.js';
import zoom from './effects/zoom.js';

export const EFFECTS = Object.freeze({ zoom, whip });
export const EFFECT_IDS = Object.freeze(Object.keys(EFFECTS));

export const UNKNOWN_EFFECT = 'This app does not know this effect, so it is not drawn.';
const NEWER = 'This effect was made by a newer version of the app, so it is not drawn.';
const UNREADABLE = 'The settings of this effect cannot be read, so it is not drawn.';

/**
 * A stored effect ({ effect, v, params }) as today's version reads it: { def, params } with older settings migrated
 * (`def.migrate(params, fromVersion)`) and defaults filled in, or { refuse } with the sentence he reads. Never throws.
 */
export function readEffect({ effect, v, params = {} }, effects = EFFECTS) {
  if (!Object.hasOwn(effects, effect)) return { refuse: UNKNOWN_EFFECT };
  const def = effects[effect];
  if (v > def.version) return { refuse: NEWER };
  try {
    const current = v < def.version && def.migrate ? def.migrate(params, v) : params;
    const checked = def.params.safeParse({ ...def.defaults, ...current });
    return checked.success ? { def, params: checked.data } : { refuse: UNREADABLE };
  } catch {
    return { refuse: UNREADABLE };
  }
}
