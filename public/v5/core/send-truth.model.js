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
  return Object.freeze({ known: true, reader: raw.reader, soundGoes: raw.soundGoes, rendersInCloud: raw.rendersInCloud, voiceHeard: raw.voiceHeard, voiceMakes: raw.voiceMakes, reviewSent: raw.reviewSent === true, copied: raw.copied === true, keys: Object.freeze({ camera: raw.keys.camera, voice: raw.keys.voice, reader: raw.keys.reader }), why: typeof raw.why === 'string' && T.why[raw.why] ? raw.why : null });
}

// How a camera take's sentences open: Record's own take, the Edit screen's upload, files added to a video that is there.
const BASE = Object.freeze({ record: T.cameraBase, edit: T.uploadBase, add: T.addBase });

/** The reader when it is an AI, else null: "simple rules" is only said where the edit itself is asked for. */
export const aiReader = (reader) => (reader === 'none' ? null : reader);

/** What also gets the video, or the file: Telegram for his review, and his backup folder. */
const alsoGoes = (truth) => [...(truth.reviewSent ? [T.review] : []), ...(truth.copied ? [T.copied] : [])];

/** The sentences (strings: the setting names inside become links) said before the take is saved: for a 'voice' or 'camera' take; `screen` 'edit' or 'add' opens as that page does. */
export function sendsLines(source, truth, screen = 'record') {
  if (!truth?.known) return Object.freeze([screen === 'add' ? T.addUnknown : T.unknown]);
  if (source === 'voice' && !truth.voiceMakes) return Object.freeze([T.voiceKept, T.voiceHeard[truth.voiceHeard], ...(truth.copied ? [T.copied] : [])]);
  if (source === 'voice') return Object.freeze([T.voiceBase, T.voiceHeard[truth.voiceHeard], ...(truth.rendersInCloud ? [T.voiceRender] : []), ...alsoGoes(truth)]);
  const sound = truth.soundGoes === 'kaggle' ? [T.cameraKaggle] : truth.soundGoes === 'pc' ? [T.cameraPc] : [alsoGoes(truth).length ? T.cameraNoCloud : T.cameraNowhere, ...(truth.why ? [T.why[truth.why]] : [])];
  const words = truth.soundGoes === 'nowhere' ? null : T.fresh.words[aiReader(truth.reader)];
  return Object.freeze([BASE[screen], ...sound, ...(words ? [words] : []), ...(truth.rendersInCloud && truth.soundGoes !== 'nowhere' ? [T.cameraRender] : []), ...alsoGoes(truth)]);
}

/** The sentences of "Edit your recording": where the sound, the words and the video go. `raw` is the answer of GET /api/recordings/truth. */
export function freshLines(raw) {
  const truth = truthOf(raw);
  const words = T.fresh.words[raw?.reader];
  if (!truth.known || !words) return Object.freeze([T.addUnknown]);
  const { sound, video, change } = T.fresh;
  if (truth.soundGoes === 'nowhere') return Object.freeze([sound.nowhere, ...(truth.why ? [T.why[truth.why]] : []), video.here, ...alsoGoes(truth), ...(truth.why === 'noSpeech' ? [change] : [])]);
  const cloud = truth.soundGoes === 'kaggle' || truth.rendersInCloud;
  return Object.freeze([sound[truth.soundGoes], words, truth.rendersInCloud ? video.kaggle : video.here, ...alsoGoes(truth), ...(cloud ? [change] : [])]);
}
