// UI3 step 6: the server's answer to "what leaves this laptop when I save a take?" and the sentences that say it. Pure.
// Shared by the Record screen (before Use this take) and the Edit screen (before its upload): one wording, one set of keys.
import { TRUTH as T } from '../strings/en.record.truth.js';

const SOUND = Object.freeze(['kaggle', 'pc', 'nowhere']);
const HEARD = Object.freeze(['pc', 'deepgram', 'nowhere']);

/** { known: true, soundGoes, rendersInCloud, voiceHeard, why } for a whole answer, else { known: false }: never a guess. */
export function truthOf(raw) {
  const ok = raw && typeof raw === 'object' && SOUND.includes(raw.soundGoes) && typeof raw.rendersInCloud === 'boolean' && HEARD.includes(raw.voiceHeard)
    && typeof raw.voiceMakes === 'boolean' && typeof raw.keys?.camera === 'string' && typeof raw.keys?.voice === 'string';
  if (!ok) return Object.freeze({ known: false });
  return Object.freeze({ known: true, soundGoes: raw.soundGoes, rendersInCloud: raw.rendersInCloud, voiceHeard: raw.voiceHeard, voiceMakes: raw.voiceMakes, keys: Object.freeze({ camera: raw.keys.camera, voice: raw.keys.voice }), why: typeof raw.why === 'string' && T.why[raw.why] ? raw.why : null });
}

/** The sentences (strings: the setting names inside become links) said before the take is saved: for a 'voice' or 'camera' take; `screen` 'edit' opens as the Edit upload does. */
export function sendsLines(source, truth, screen = 'record') {
  if (!truth?.known) return Object.freeze([T.unknown]);
  if (source === 'voice' && !truth.voiceMakes) return Object.freeze([T.voiceKept, T.voiceHeard[truth.voiceHeard]]);
  if (source === 'voice') return Object.freeze([T.voiceBase, T.voiceHeard[truth.voiceHeard], ...(truth.rendersInCloud ? [T.voiceRender] : [])]);
  const sound = truth.soundGoes === 'kaggle' ? [T.cameraKaggle] : truth.soundGoes === 'pc' ? [T.cameraPc] : [T.cameraNowhere, ...(truth.why ? [T.why[truth.why]] : [])];
  return Object.freeze([screen === 'edit' ? T.uploadBase : T.cameraBase, ...sound, ...(truth.rendersInCloud && truth.soundGoes !== 'nowhere' ? [T.cameraRender] : [])]);
}
