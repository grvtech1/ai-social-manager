// The promise a page made about a take: "this is what happens to it" (the key of src/content/record-truth.js). A page that sends
// truth_key with its upload holds the server to it at every point where something could leave this laptop: before the file is read,
// after it is stored (a slow upload can outlive a setting), and right before a queued step sends anything. A promise that no
// longer holds keeps the take, starts nothing, and says why on the video. An upload with no key (an older screen) is not checked.
import { keyNameOf, recordTruth } from './record-truth.js';
import { noteChainStopped } from './recording-route.js';

export const PROMISE_BROKEN = 'A setting changed after you chose this recording, so nothing was sent. Check where it goes now in Settings, then press Transcribe.';

/** The key of what this kind of take depends on right now, or null for a kind that has no key. */
function keyNow(db, settings, secrets, { kind, contentId, viaPhone = false }, seams = {}) {
  const name = keyNameOf(kind);
  return name && contentId ? recordTruth(db, settings, secrets, { contentId, viaPhone }, seams).keys[name] : null;
}

/** An upload's key against now: { promise, broken }. promise is the key he was shown (null: none was sent, so nothing is held to). */
export function uploadPromise(db, settings, secrets, { kind, contentId, viaPhone, truthKey }, seams) {
  const checked = truthKey !== undefined && Boolean(contentId) && Boolean(keyNameOf(kind));
  if (!checked) return { promise: null, broken: false };
  const promise = String(truthKey);
  return { promise, broken: promise !== keyNow(db, settings, secrets, { kind, contentId, viaPhone }, seams) };
}

/** Right before a queued chain step sends or makes anything: `{ chainStopped }` (and the reason on the video) when its promise broke, else null. */
export function holdChainStep(db, settings, secrets, { contentId, promise }, log = () => {}, seams) {
  if (!promise || keyNow(db, settings, secrets, { kind: 'take_video', contentId }, seams) === promise) return null;
  noteChainStopped(db, contentId, PROMISE_BROKEN, log);
  return { chainStopped: 'promise_changed' };
}

/** After the file is stored and the promise is broken: the video says so (the take stays). */
export const keepWithoutSending = (db, contentId, log) => { if (contentId) noteChainStopped(db, contentId, PROMISE_BROKEN, log); };
