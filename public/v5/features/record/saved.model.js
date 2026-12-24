// UI3 step 6: what the screen says after a take is saved, taken from the upload's own answer (src/web/api-content.js POST /api/assets):
// aiEditStarts = the transcription of a camera take is queued for that time; aiEditWaits = it does not start by itself, and why;
// applied / notApplied = what happened to the video when a voice narration came in. Pure.
import { fmt } from '../../strings/en.js';
import { CAPTURE as K } from '../../strings/en.record.js';

const MINUTE = 60_000;
const sentence = (s) => (/[.!?]$/.test(String(s).trim()) ? String(s).trim() : `${String(s).trim()}.`);

/** One or two plain sentences about what the server did with the take. */
export function savedNote({ source, response, now = Date.now() }) {
  const r = response ?? {};
  if (source === 'voice') {
    if (r.notApplied) return sentence(r.notApplied);
    return r.applied ? K.voiceAdded : K.voiceKept;
  }
  if (r.aiEditStarts) return fmt(K.startsIn, { n: Math.max(1, Math.round((Date.parse(r.aiEditStarts) - now) / MINUTE)) });
  return `${r.aiEditWaits ? `${sentence(r.aiEditWaits)} ` : ''}${K.savedPlain}`;
}

/** Where to go on: Make after a saved voice (the narration is used there), Edit after a saved camera take. */
export function wayOn(st) {
  const saved = Object.values(st.takes).flat().filter((t) => t.used);
  return Object.freeze({ make: saved.some((t) => t.source === 'voice'), edit: saved.some((t) => t.source === 'camera') });
}
