// How a video opens, read from its first spoken line by fixed word rules (src/qc/hook.js has the patterns), so Results can
// show which openings people skip less. It only describes: nothing is blocked or warned about from here.
import { openingSaid } from '../content/spoken-opening.js';
import { ADDRESS, NAME_FIRST } from '../qc/hook.js';

const OPENING_WORDS = 8; // about the first three seconds
const AI_FIRST = /^(?:ai|a\.i\.|एआई)(?![\p{L}\p{N}])/iu;

export const OPENING_LABELS = Object.freeze({ ai_first: 'Starts with "AI"', name_first: 'Starts with a known name', to_viewer: 'Talks to the viewer', story: 'A story or a fact' });

/** 'ai_first' | 'name_first' | 'to_viewer' | 'story' for a package, or null when its first line is not known. */
export function openingTypeOf(pkg) {
  const said = String(openingSaid(pkg)).trim().split(/\s+/).slice(0, OPENING_WORDS).join(' ').replace(/^[^\p{L}\p{N}]+/u, '');
  if (!said) return null;
  if (AI_FIRST.test(said)) return 'ai_first';
  if (NAME_FIRST.test(said)) return 'name_first';
  return ADDRESS.test(said) ? 'to_viewer' : 'story';
}
