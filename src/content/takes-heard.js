// Which of his files have words the app can cut on, and why another one has none. Pure: takes are asset rows with their `meta`
// parsed (takesOf in takes-job.js). A take without words keeps the reason in its meta (`notHeard`), until it is heard.
import { DOUBT_BELOW } from '../cloud/asr-kaggle.js';
import { romaniseToken } from '../media/romanise.js';
import { savedTranscript } from '../media/transcript.js';

/** This PC's small model wrote these words: they do not follow Hinglish well enough to cut on. */
export const WEAK_SOURCE = 'this PC (Whisper)';

/** Why a file has no words, as he reads it (the error itself stays in the job's log). */
export const WHY = Object.freeze({
  silent: 'No words were heard in it.',
  noSound: 'It has no sound.',
  late: 'Finding its words took too long.',
  long: 'It is too long for the app. Split it into files of at most about 20 minutes.',
  failed: 'Finding its words did not finish.',
  memory: 'Your laptop had too little free memory to find its words. Close programs that you do not use.',
  unread: 'The app could not read it.',
  weak: 'Only the small model on this laptop heard it, and that one does not follow Hinglish well enough.',
  waits: 'The app has not listened to it yet.',
});

const EDGE = 0.05;
const NO_LENGTH = 86_400; // what "leave it out" sends for a take that is not measured yet: a day (public/v5 marks.model.js)

/** He left all of it out (one range over the whole take): it is not heard, not cut and not asked about. */
export const isLeftOut = (take) => (take.meta.exclude ?? []).some((r) => r.from <= EDGE && r.to >= (take.meta.takeLook?.seconds || NO_LENGTH / 2) - EDGE);

export const isWeak = (take) => savedTranscript(take)?.provenance.source === WEAK_SOURCE;

/** It has words that are good enough to cut on. */
export const isHeard = (take) => Boolean(savedTranscript(take)) && !isWeak(take);

/** Words heard on this PC as a transcript keeps them: in Roman letters, and marked when the recogniser was not sure (as Kaggle's are). */
export const heardWords = (words) => words
  .map((w) => ({ text: romaniseToken(String(w.text).trim()).replace(/[<>]/g, '').slice(0, 40), start: w.start, end: w.end, ...(w.p < DOUBT_BELOW ? { doubt: true } : {}) }))
  .filter((w) => /[\p{L}\p{N}]/u.test(w.text));

/** The key of WHY for a hearing that threw. */
export function whyFailed(err) {
  if (err?.details?.silent) return 'silent'; // it was heard to the end, and nobody speaks in it (asr-faster-whisper.js)
  if (err?.code === 'media_timeout') return 'late';
  if (err?.outOfMemory) return 'memory';
  return /does not contain any stream|matches no streams/i.test(String(err?.message)) ? 'noSound' : 'failed';
}

/** { files, without: [{ id, name, why }] } for the takes he uses, or null when each one has words to cut on. */
export function filesWithoutWords(takes) {
  const used = takes.filter((t) => !isLeftOut(t));
  const without = used.filter((t) => !isHeard(t)).map((t) => ({ id: t.id, name: t.original_name, why: isWeak(t) ? WHY.weak : WHY[t.meta.notHeard?.why] ?? WHY.waits }));
  return without.length ? { files: used.length, without } : null;
}
