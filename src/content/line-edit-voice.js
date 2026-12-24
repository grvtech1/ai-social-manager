// What a hand edit of one line does to the SOUND of a video, said before he agrees (and checked again before any write).
//   own       his own recording plays (a camera or avatar clip, or an uploaded narration): the old sound would stay, so the edit is refused
//   animated  the animated pipeline makes the video: the standard render is skipped, so nothing is queued here
//   waiting   the video still waits for something he adds (his clip, photo or voice recording)
//   stored    a voice made before the render (zonos, indicf5, voxcpm2, or one pinned to this script) is matched to the WHOLE script: a render
//             after an edit would stop with "Script has changed", so no render is queued until a new AI voice is made
//   paid      ElevenLabs or OpenAI: a render sends every line again (tts.js), which costs credits
//   free      Kokoro, Windows voice, Piper: every line is made again on this PC
import { STORED_NARRATION_ENGINES, voiceFor } from '../media/voice-engines.js';
import { presenterMode } from './presenter.js';
import { waitingFor } from './presenter-actions.js';

const CLIP_VOICE = new Set(['camera', 'avatar']);
const PAID_VOICES = new Set(['elevenlabs', 'openai']);

/** What the save waits for when it queues no render: kind -> words after "Waiting for". */
export const HOLD = Object.freeze({ stored: 'a new AI voice', animated: 'a new animated video' });

export function lineVoiceKind(db, settings, contentId, pkg) {
  const upload = db.get("SELECT 1 AS found FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", contentId);
  const mode = presenterMode(pkg);
  if (upload || (CLIP_VOICE.has(mode) && pkg.presenter?.assetId)) return 'own';
  if (mode === 'animated') return 'animated';
  if (waitingFor(db, settings, contentId, pkg)) return 'waiting';
  const provider = voiceFor(settings, pkg).provider;
  if (pkg.voice?.narrationAssetId || STORED_NARRATION_ENGINES.has(provider)) return 'stored';
  return PAID_VOICES.has(provider) ? 'paid' : 'free';
}
