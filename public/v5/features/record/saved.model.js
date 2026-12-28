// UI3 step 6: what the screen says after a take is saved, taken from the upload's own answer (src/web/api-content.js POST /api/assets):
// aiEditStarts = the transcription of a camera take is queued for that time; aiEditWaits = it does not start by itself, and why;
// applied / notApplied = what happened to the video when a voice narration came in. Pure.
import { fmt } from '../../strings/en.js';
import { CAPTURE as K, OWN } from '../../strings/en.record.js';
import { TRUTH } from '../../strings/en.record.truth.js';
import { minutesText } from '../../core/minutes.js';
import { placeNames } from '../../core/place-names.js';

const MINUTE = 60_000;
const sentence = (s) => (/[.!?]$/.test(String(s).trim()) ? String(s).trim() : `${String(s).trim()}.`);

/** The server stamped the voice with this script (it found the version current): the fingerprint is in the saved asset. */
function tiedToScript(r) {
  try { return typeof JSON.parse(r.meta_json ?? 'null')?.narrationFingerprint === 'string'; } catch { return false; }
}

/** One or two plain sentences about what the server did with the take. */
export function savedNote({ source, response, now = Date.now(), truth = null }) {
  const r = response ?? {};
  if (r.promiseBroken) return TRUTH.held; // kept, but a setting changed while it was uploading: the server started nothing
  if (source === 'voice') {
    if (r.notApplied) return sentence(r.notApplied);
    const base = r.applied ? K.voiceAdded : K.voiceKept;
    return r.narrationNote ? `${base} ${sentence(r.narrationNote)}` : tiedToScript(r) ? `${base} ${OWN.match}.` : base;
  }
  if (r.notApplied) return sentence(r.notApplied); // a finished reel: the take is only kept
  if (r.aiEditStarts) {
    const where = truth?.known ? { kaggle: K.startsIn, pc: K.startsInPc }[truth.soundGoes] : null;
    return fmt(where ?? K.startsInUnknown, { minutes: minutesText(Math.max(1, Math.round((Date.parse(r.aiEditStarts) - now) / MINUTE))) });
  }
  return `${r.aiEditWaits ? `${sentence(placeNames(r.aiEditWaits))} ` : ''}${K.savedPlain}`;
}

/** Where to go on: Make after a saved voice (the narration is used there), Edit after a saved camera take or the files he added. */
export function wayOn(st, added = '') {
  const saved = Object.values(st.takes).flat().filter((t) => t.used);
  return Object.freeze({ make: saved.some((t) => t.source === 'voice'), edit: Boolean(added) || saved.some((t) => t.source === 'camera') });
}
