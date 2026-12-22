// App v5 (UI3 Settings slice B3): the words of the 31 System fields. They are the older System screen's own (strings settingsA.system.fields, found
// by each field's key), so the two looks cannot name a field differently. Not a model file: this is the one file that reads the field words of the
// older strings (the model does not take a field's words from them). Own names only: a value such as 'constructor' must not find a function on the prototype.
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { SYSTEM_DEFS } from './system.model.js';

const FIELDS = V2.settingsA.system.fields;
const own = (obj, key) => Object.hasOwn(obj, key);
const DEF_OF = new Map(SYSTEM_DEFS.map((d) => [d.path, d]));

/** { label, hint? } of a System field, or null for any other path. */
export function systemWords(path) {
  const def = typeof path === 'string' ? DEF_OF.get(path) : null;
  if (!def || !own(FIELDS, def.key)) return null;
  const { label, hint } = FIELDS[def.key];
  return Object.freeze({ label, ...(hint ? { hint } : {}) });
}

/** The name of one pick of a System field (a Kaggle machine, a clip model, a weekday), else null. */
export function systemOptionLabel(path, value) {
  const def = typeof path === 'string' ? DEF_OF.get(path) : null;
  const names = def && own(FIELDS, def.key) ? FIELDS[def.key].options : null;
  return names && typeof value === 'string' && own(names, value) ? names[value] : null;
}

// Longest first: no path is the start of another, but a later field must never be eaten by an earlier, shorter name.
const BY_LENGTH = [...DEF_OF.keys()].sort((a, b) => b.length - a.length);

/** A sentence of the older save controller that names a field by its path ("Fix first: backup.keep") with the field's words instead. */
export function systemLabelsIn(text) {
  let out = String(text ?? '');
  for (const path of BY_LENGTH) if (out.includes(path)) out = out.split(path).join(systemWords(path)?.label ?? path);
  return out;
}
