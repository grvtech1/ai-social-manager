// What leaves this laptop when he saves a take on the Record screen. Read only: it asks the functions that decide it, so the
// page never promises something the server will not do.
//   soundGoes      'kaggle' (the sound of a camera take is sent to find the words) | 'pc' (heard on this laptop) | 'nowhere'
//   rendersInCloud cloud rendering is on: a render of this video (its files, his voice and any camera clip) goes to Kaggle
//   voiceHeard     where the words of a voice recording are found for the captions: 'deepgram' | 'pc' | 'nowhere' (src/media/timing.js hearRecording)
//   voiceMakes     a saved voice makes the video again (false: approved, a finished reel, or a video built on a camera clip: the voice is only kept)
//   reviewSent     a video made again goes to his Telegram for review (src/notify/telegram.js sendReview; a file over its limit: only the cover)
//   copied         what is saved is also copied to his backup folder, which may be on a cloud drive (src/ops/vault.js)
//   keys           { camera, voice }: what each kind of take depends on. The page sends its key with the upload; the server refuses (409) when it
//                  differs from the answer now, so a setting changed in another tab can never send a take the page did not describe.
//   why            when soundGoes is 'nowhere': 'phone' | 'locked' | 'reel' | 'off' | 'points' | 'noSpeech', else null
import { cloudConfigured } from '../cloud/batches.js';
import { routesThroughAiEdit, takeUploadStartsChain } from './recording-route.js';
import { LINES_ENGINE } from './story-plan.js';
import { TAKE_KIND } from './takes-job.js';
import { CLIP_MODES } from './presenter-actions.js';
import { notAppliedNote } from './finished-reel.js';
import { currentVersion } from './store.js';
import { presenterMode } from './presenter.js';
import { fasterWhisperFiles } from '../media/asr-faster-whisper.js';
import { whisperDisabled } from '../media/asr.js';

const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);

const isLocked = (db, contentId) => LOCKED.has(db.get('SELECT state FROM content_items WHERE id = ?', contentId)?.state);

function whyNot(db, settings, contentId, viaPhone, reel) {
  if (reel) return 'reel';
  if (viaPhone) return 'phone';
  if (isLocked(db, contentId)) return 'locked';
  if (settings.aiEdit?.fromRecorder === false) return 'off';
  if ((settings.aiEdit?.engine ?? LINES_ENGINE) !== LINES_ENGINE) return 'points';
  return 'noSpeech';
}

/** The rule of checkAlerts: Telegram is on, a phone is paired, and he wants the review there. */
const reviewOnTelegram = ({ notifications: n }) => Boolean(n.telegram.enabled && n.telegram.chatId && n.notifyOnReview);

/** The same order hearRecording uses: Deepgram when chosen and its key is saved, else this PC's Whisper unless that is off. */
const voiceHeardOf = (settings, secrets, whisperOff) => (settings.production.timing?.method === 'deepgram' && secrets.has('deepgram_api_key') ? 'deepgram' : whisperOff(settings) ? 'nowhere' : 'pc');

/** The same rule onAssetUploaded and the upload route use for a narration: not on a locked video, not over a finished reel, not on a clip-based video. */
function voiceMakesVideo(db, contentId) {
  const item = db.get('SELECT state, current_version_id FROM content_items WHERE id = ?', contentId);
  if (!item?.current_version_id || LOCKED.has(item.state)) return false;
  if (notAppliedNote(db, { kind: 'audio_narration', content_id: contentId })) return false;
  return !CLIP_MODES.has(presenterMode(currentVersion(db, contentId).package));
}

/** Which of the two keys an upload of this asset kind carries: a voice narration or a camera take. Anything else: null. */
export const keyNameOf = (kind) => (kind === 'audio_narration' ? 'voice' : kind === TAKE_KIND ? 'camera' : null);

/** `contentId` null: a recording that is not made yet. A new one is never locked, a finished reel or built on a clip. */
export function recordTruth(db, settings, secrets, { contentId, viaPhone = false }, { whisperReady = fasterWhisperFiles, whisperOff = whisperDisabled } = {}) {
  const isNew = contentId === null;
  const voiceHeard = voiceHeardOf(settings, secrets, whisperOff);
  const voiceMakes = isNew || voiceMakesVideo(db, contentId);
  const done = (soundGoes, rendersInCloud, why) => ({ soundGoes, rendersInCloud, voiceHeard, voiceMakes, reviewSent, copied: Boolean(settings.backup.copyToDir), keys: { camera: `${soundGoes}|${rendersInCloud}`, voice: `${voiceHeard}|${rendersInCloud}|${voiceMakes}` }, why });
  // A finished reel keeps its own picture and sound: a take is only kept with it (the upload route answers notApplied and starts no chain).
  const reel = !isNew && Boolean(notAppliedNote(db, { kind: TAKE_KIND, content_id: contentId }));
  const reviewSent = reviewOnTelegram(settings) && (isNew || !(reel || isLocked(db, contentId)));
  const starts = isNew ? !viaPhone && routesThroughAiEdit(settings, secrets, whisperReady)
    : !reel && takeUploadStartsChain(db, settings, secrets, { kind: TAKE_KIND, contentId, viaPhone }, whisperReady);
  const rendersInCloud = cloudConfigured(settings, secrets);
  if (!starts) return done('nowhere', rendersInCloud, whyNot(db, settings, contentId, viaPhone, reel));
  return done(settings.production.timing?.method === 'faster-whisper' ? 'pc' : 'kaggle', rendersInCloud, null);
}
