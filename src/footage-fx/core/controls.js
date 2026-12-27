// The settings of a recipe: the check behind every stored effect. Every limit is in the control itself.

const isPlain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const within = (value, min, max) => typeof value === 'number' && value >= min && value <= max;
const ASSET_ID = /^[A-Za-z0-9_-]{1,80}$/;
const CHECKS = {
  choice: (c, v) => typeof v === 'string' && Object.hasOwn(c.options, v),
  point: (_c, v) => isPlain(v) && Object.keys(v).length === 2 && within(v.x, 0, 1) && within(v.y, 0, 1),
  seconds: (c, v) => within(v, c.min, c.max),
  amount: (c, v) => within(v, c.min, c.max),
  toggle: (_c, v) => typeof v === 'boolean',
  text: (c, v) => typeof v === 'string' && v.length <= c.max,
  // a captured web page the effect brings with it, and the words to show on it
  page: (c, v) => isPlain(v) && Object.keys(v).length === 2 && typeof v.assetId === 'string' && ASSET_ID.test(v.assetId)
    && typeof v.text === 'string' && v.text.trim() !== '' && v.text.length <= c.max,
};

/** { success, data } for the settings a user chose; a setting left out is not an error (the control's `start` is used). */
export function checkControls(controls, params) {
  const success = isPlain(params)
    && Object.entries(params).every(([name, value]) => Object.hasOwn(controls, name) && CHECKS[controls[name].kind](controls[name], value));
  return success ? { success, data: { ...params } } : { success };
}

/** Every control's value for a recipe: what was chosen, else its start. A choice gives what its option stands for. */
export const settingsOf = (recipe, params) => Object.fromEntries(Object.entries(recipe.controls).map(([name, control]) => {
  const chosen = params[name] ?? control.start;
  return [name, control.kind === 'choice' ? control.options[chosen] : chosen];
}));

export const UNKNOWN_EFFECT = 'This app does not know this effect, so it is not drawn.';
const NEWER = 'This effect was made by a newer version of the app, so it is not drawn.';
const UNREADABLE = 'The settings of this effect cannot be read, so it is not drawn.';

/**
 * A stored effect ({ effect, v, params }) as today's version reads it: { def, params } with older settings migrated
 * (`def.migrate(params, fromVersion)`) and defaults filled in, or { refuse } with the sentence he reads. Never throws.
 */
export function readEffect({ effect, v, params = {} }, effects) {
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
