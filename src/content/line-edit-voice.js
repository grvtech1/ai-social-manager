// What a hand edit of one line does to the SOUND of a video, said before he agrees (and checked again before any write).
//   baked     a finished reel (made outside the app): an app render would replace its picture and sound, so the edit is refused
//   own       his own recording plays (his takes, a camera or avatar clip, or an uploaded narration): the old sound would stay, so the edit is refused
//   animated  the animated pipeline makes the video: the standard render is skipped, so nothing is queued here
//   waiting   the video still waits for something he adds (his clip, photo or voice recording)
//   stored    a voice made before the render (zonos, indicf5, voxcpm2, or one pinned to this script) is matched to the WHOLE script: a render
//             after an edit would stop with "Script has changed", so no render is queued until a new AI voice is made
//   paid      ElevenLabs or OpenAI: a render sends every line again (tts.js), which costs credits
//   free      Kokoro, Windows voice, Piper: every line is made again on this PC
import { STORED_NARRATION_ENGINES, voiceFor } from '../media/voice-engines.js';
import { narrationFingerprint } from '../media/tts-indicf5.js';
import { isFinishedFile } from './finished-file.js';
import { parseJson } from '../core/util.js';
import { beforeFirstJoin } from './editor-source.js';
import { presenterMode } from './presenter.js';
import { waitingFor } from './presenter-actions.js';

const CLIP_VOICE = new Set(['camera', 'avatar']);
export const PAID_VOICES = new Set(['elevenlabs', 'openai']);

/** `version` = the current version row: a finished reel is told by its maker or by the render in use (finished-file.js). */
export function lineVoiceKind(db, settings, contentId, pkg, version = null) {
  if (isFinishedFile(db, contentId, version)) return 'baked';
  const upload = db.get("SELECT 1 AS found FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", contentId);
  const mode = presenterMode(pkg);
  if (upload || beforeFirstJoin(pkg) || (CLIP_VOICE.has(mode) && pkg.presenter?.assetId)) return 'own';
  if (mode === 'animated') return 'animated';
  if (waitingFor(db, settings, contentId, pkg)) return 'waiting';
  const provider = voiceFor(settings, pkg).provider;
  if (pkg.voice?.narrationAssetId || STORED_NARRATION_ENGINES.has(provider)) return 'stored';
  return PAID_VOICES.has(provider) ? 'paid' : 'free';
}

/**
 * Whether the stored voice already says these scenes (the old words put back): a render would find it, so the save need not wait.
 * The same match the render makes (src/media/tts-indicf5.js): the voice pinned to the script, else the newest one made for this text.
 * A voice with no fingerprint (a very old one) does not count: it would play whatever it says.
 */
export function storedVoiceMatches(db, contentId, pkg, scenes) {
  const fingerprint = narrationFingerprint(scenes);
  const pinned = pkg.voice?.narrationAssetId;
  const row = pinned
    ? db.get("SELECT meta_json FROM assets WHERE id = ? AND content_id = ? AND kind = 'voice_narration'", pinned, contentId)
    : db.get("SELECT meta_json FROM assets WHERE content_id = ? AND kind = 'voice_narration' AND json_extract(meta_json, '$.narrationFingerprint') = ? LIMIT 1", contentId, fingerprint);
  const meta = parseJson(row?.meta_json, null);
  return meta?.narrationFingerprint === fingerprint;
}
