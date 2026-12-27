// App v5 (UI3 Settings slice B2): the words of the 32 AI fields. They are the older AI screen's own (strings settingsA.ai.fields, found by each
// field's key; the picks of a task use settingsA.ai.taskOptions), so the two looks cannot name a field differently. Not a model file: it reads
// the older strings (the models stay free of them). Own names only: a value such as 'constructor' must not find a function on the prototype.
import { STRINGS as V2 } from '../../../v2/strings/en.js';
import { ai as A } from '../../strings/en.ai.js';
import { AI_DEFS } from './ai.model.js';

const FIELDS = V2.settingsA.ai.fields;
const TASK_PICKS = V2.settingsA.ai.taskOptions;
const own = (obj, key) => Object.hasOwn(obj, key);
const DEF_OF = new Map(AI_DEFS.map((d) => [d.path, d]));

/** { label, hint } of an AI field, or null for any other path. */
export function aiWords(path) {
  const def = typeof path === 'string' ? DEF_OF.get(path) : null;
  if (!def || !own(FIELDS, def.key)) return null;
  const { label, hint } = FIELDS[def.key];
  return Object.freeze({ label, ...(hint ? { hint } : {}) });
}

/** The name of one pick of an AI field (a level of effort, an AI for a task), else null. */
export function aiOptionLabel(path, value) {
  const def = typeof path === 'string' ? DEF_OF.get(path) : null;
  if (!def || !def.options) return null;
  const own1 = own(FIELDS, def.key) && FIELDS[def.key].options && own(FIELDS[def.key].options, value) ? FIELDS[def.key].options[value] : null;
  return own1 ?? (own(TASK_PICKS, value) ? TASK_PICKS[value] : null);
}

// Longest first: no path is the start of another, but a later field must never be eaten by an earlier, shorter name.
const BY_LENGTH = [...DEF_OF.keys()].sort((a, b) => b.length - a.length);

/** A sentence of the older save controller that names a field by its path ("Fix first: ai.local.threads") with the field's words instead. */
export function aiLabelsIn(text) {
  let out = String(text ?? '');
  for (const path of BY_LENGTH) if (out.includes(path)) out = out.split(path).join(aiWords(path)?.label ?? path);
  return out;
}

const SWITCH_WORDS = Object.freeze({
  suggest: A.changes, // its own words here: the list to tick stands in Edit of this look (title, label, help, needsFree, savedOn, savedOff)
  pacing: V2.settingsA.ai.pacing, // title, label, help, savedOn, savedOff
  design: V2.posts.design.settings, // title, label, help, savedOn, savedOff
});

/** The older words of one instant switch (title, label, help, and its two "saved" sentences), or null for an unknown switch. */
export const switchWords = (id) => (typeof id === 'string' && own(SWITCH_WORDS, id) ? SWITCH_WORDS[id] : null);
