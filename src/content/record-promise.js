// The promise a page made about a take: "this is what happens to it" (the key of src/content/record-truth.js). A page that sends
// truth_key with its upload holds the server to it at every point where something could leave this laptop: before the file is read,
// after it is stored (a slow upload can outlive a setting), right before a queued transcription sends the sound, and in the render the
// chain queues (promise-limits.js). An upload with no key (an older screen) is held to the server's own key of the time it was queued.
import { AppError } from '../core/errors.js';
import { keyNameOf, recordTruth } from './record-truth.js';
import { noteChainStopped } from './recording-route.js';

export const PROMISE_BROKEN = 'A setting changed after you chose this recording, so it was not sent. Check where it goes now in Settings, then press Transcribe.';
export const PROMISE_BROKEN_VOICE = 'A setting changed after you chose this voice recording, so it was saved but not added to the video, and nothing was sent. Check where it goes now in Settings, then add it again.';

/** The key of what this kind of take depends on right now, or null for a kind that has no key. */
function keyNow(db, settings, secrets, { kind, contentId, viaPhone = false }, seams = {}) {
  const name = keyNameOf(kind);
  return name && contentId ? recordTruth(db, settings, secrets, { contentId, viaPhone }, seams).keys[name] : null;
}

/**
 * An upload's key against now: { promise, now, broken }. promise is the key he was shown (null: none was sent), now the server's key at this moment
 * (null for a kind with no key), broken is true only when a key was sent and differs.
 */
export function uploadPromise(db, settings, secrets, { kind, contentId, viaPhone, truthKey }, seams) {
  const now = keyNow(db, settings, secrets, { kind, contentId, viaPhone }, seams);
  const sent = truthKey !== undefined && now !== null;
  return { promise: sent ? String(truthKey) : null, now, broken: sent && String(truthKey) !== now };
}

/**
 * Right before a queued transcription sends the sound: stops (and says why on the video) unless every promise the job was queued under still holds.
 * When the video cannot take a note (his lines exist, or it is locked) the job fails with the reason, so it is still seen. Else null.
 */
export function holdChainStep(db, settings, secrets, { contentId, promises }, log = () => {}, seams) {
  const kept = Array.isArray(promises) ? promises : [];
  const now = keyNow(db, settings, secrets, { kind: 'take_video', contentId }, seams);
  if (kept.every((p) => p === now)) return null;
  if (!noteChainStopped(db, contentId, PROMISE_BROKEN, log)) throw new AppError('promise_changed', PROMISE_BROKEN, { status: 409 });
  return { chainStopped: 'promise_changed' };
}

/** After the file is stored and the promise is broken: the video says so (the take stays). */
export const keepWithoutSending = (db, contentId, kind, log) => { if (contentId) noteChainStopped(db, contentId, kind === 'audio_narration' ? PROMISE_BROKEN_VOICE : PROMISE_BROKEN, log); };
