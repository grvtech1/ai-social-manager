// UI3, Script screen: a new line for something he shows. Pure: what may be named what (the same rules as "Use my own file" on
// Make), where the line goes, and the script with the line in it. The script he was shown is never changed.
import { ADD_LINE as A } from '../../strings/en.make-files.js';
import { firstName, namesFor } from '../make/line-file.model.js';
import { checkWords } from './line-edit.model.js';

export const LINES_MAX = 10; // the script's own limit (src/content/package-schema.js)
const REAL_NAMES = new Set(['Real screen recording', 'Real screenshot']);
// A new line shows his media and is neither the first line nor a demo yet: every name the kind of the file allows.
const NEW_SCENE = Object.freeze({ role: 'explanation', index: 1, media: true });

export const namesOf = (file) => namesFor(NEW_SCENE, file);
export const firstNameOf = (file) => firstName(NEW_SCENE, file);

/** At the laptop, not on a finished file or a video that plays his own recording (as for the words of a line). */
export const mayAddLine = (state) => state.canWrite && !['baked', 'own'].includes(state.voice.kind) && state.lines.length > 0;
export const isFull = (state) => state.lines.length >= LINES_MAX;
export const hasClosingLine = (state) => state.lines.some((l, i) => i > 0 && (l.role === 'takeaway' || l.role === 'cta'));

/** { ok: true, words, name } or { ok: false, error }. */
export function checkLine({ words, file, name }) {
  const said = checkWords(words);
  if (!said.ok) return Object.freeze({ ok: false, error: said.error });
  if (!file) return Object.freeze({ ok: false, error: A.noFile });
  const chosen = name || firstNameOf(file);
  if (!namesOf(file).includes(chosen)) return Object.freeze({ ok: false, error: A.noName });
  return Object.freeze({ ok: true, words: said.words, name: chosen });
}

/** Before the takeaway, else before the closing call, else at the end; never before the first line. */
function placeOf(scenes) {
  const at = ['takeaway', 'cta'].map((role) => scenes.findIndex((s, i) => i > 0 && s.role === role)).find((i) => i > 0);
  return at ?? scenes.length;
}

const newId = (scenes, seed) => {
  const taken = new Set(scenes.map((s) => s.id));
  for (let n = seed; ; n += 1) {
    const id = `m${n.toString(36).slice(-6)}`;
    if (!taken.has(id)) return id;
  }
};

/** A real recording or screenshot is a demo; anything drawn explains. A name that says AI sets the flags the platforms need. */
export function packageWithLine(pkg, { words, file, name }, seed = Date.now()) {
  const scenes = pkg.scenes;
  const line = { id: newId(scenes, seed), role: REAL_NAMES.has(name) ? 'demo' : 'explanation', narration: words, visual: { type: 'media', assetId: file.id, label: name }, claimIds: [] };
  const at = placeOf(scenes);
  const next = { ...pkg, scenes: [...scenes.slice(0, at), line, ...scenes.slice(at)] };
  if (name !== 'AI-generated illustration') return next;
  return {
    ...next,
    disclosures: { ...pkg.disclosures, aiGeneratedVisuals: true },
    platforms: { ...pkg.platforms, instagram: { ...pkg.platforms?.instagram, isAiGenerated: true } },
  };
}
