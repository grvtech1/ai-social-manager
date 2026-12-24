// What leaves this laptop when he saves a take on the Record screen. Read only: it asks the functions that decide it, so the
// page never promises something the server will not do.
//   soundGoes      'kaggle' (the sound of a camera take is sent to find the words) | 'pc' (heard on this laptop) | 'nowhere'
//   rendersInCloud cloud rendering is on: a render of this video (its files, his voice and any camera clip) goes to Kaggle
//   why            when soundGoes is 'nowhere': 'phone' | 'locked' | 'off' | 'points' | 'noSpeech', else null
import { cloudConfigured } from '../cloud/batches.js';
import { takeUploadStartsChain } from './recording-route.js';
import { LINES_ENGINE } from './story-plan.js';
import { TAKE_KIND } from './takes-job.js';
import { fasterWhisperFiles } from '../media/asr-faster-whisper.js';

const LOCKED = new Set(['approved', 'scheduled', 'uploading', 'published']);

function whyNot(db, settings, contentId, viaPhone) {
  if (viaPhone) return 'phone';
  if (LOCKED.has(db.get('SELECT state FROM content_items WHERE id = ?', contentId)?.state)) return 'locked';
  if (settings.aiEdit?.fromRecorder === false) return 'off';
  if ((settings.aiEdit?.engine ?? LINES_ENGINE) !== LINES_ENGINE) return 'points';
  return 'noSpeech';
}

export function recordTruth(db, settings, secrets, { contentId, viaPhone = false }, { whisperReady = fasterWhisperFiles } = {}) {
  const starts = takeUploadStartsChain(db, settings, secrets, { kind: TAKE_KIND, contentId, viaPhone }, whisperReady);
  const rendersInCloud = cloudConfigured(settings, secrets);
  if (!starts) return { soundGoes: 'nowhere', rendersInCloud, why: whyNot(db, settings, contentId, viaPhone) };
  return { soundGoes: settings.production.timing?.method === 'faster-whisper' ? 'pc' : 'kaggle', rendersInCloud, why: null };
}
