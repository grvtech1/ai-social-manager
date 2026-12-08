// H1: per-video voice engine selection and status checks.
// Contract: voiceFor returns a NEW voice object; nothing is ever mutated.
import { speechText } from './tts.js';
import { zonosTools } from '../voice/zonos-tools.js';

/**
 * Engines whose narration is produced before the render (on Kaggle, or zonos on this laptop) and stored as a voice_narration asset.
 * Used by tts.js (routing), bundle.js (asset list), editor-range-preview.js (range guard),
 * and creator-review.js (cloned-voice check) so each file imports one truth instead of
 * duplicating ['indicf5', 'voxcpm2'].
 * Note: src/content/full-ai.js and src/cloud/voice-runs.js have their own local copies of
 * the same two names; those files are left unchanged per the fix brief.
 */
export const STORED_NARRATION_ENGINES = Object.freeze(new Set(['indicf5', 'voxcpm2', 'zonos']));

/**
 * Supported voice engines, their labels, and what each one needs.
 * ownVoice = the creator's own cloned voice; timeEstimateMinutes = rough wall-clock cost.
 */
export const VOICE_ENGINES = Object.freeze({
  elevenlabs: Object.freeze({
    id: 'elevenlabs',
    label: 'ElevenLabs: your cloned voice',
    ownVoice: true,
    costModel: 'per_character',
    creditsPerChar: 1,
    timeEstimateMinutes: 1,
  }),
  indicf5: Object.freeze({
    id: 'indicf5',
    label: 'IndicF5: your cloned voice (free)',
    ownVoice: true,
    costModel: 'free',
    timeEstimateMinutes: 25,
  }),
  voxcpm2: Object.freeze({
    id: 'voxcpm2',
    label: 'VoxCPM2: your cloned voice (free, runs on Kaggle)',
    ownVoice: true,
    costModel: 'free',
    timeEstimateMinutes: 30,
  }),
  zonos: Object.freeze({
    id: 'zonos',
    label: 'ZONOS: your cloned voice (free, made on this laptop)',
    ownVoice: true,
    costModel: 'free',
    timeEstimateMinutes: 10,
  }),
  kokoro: Object.freeze({
    id: 'kokoro',
    label: 'Kokoro: free AI voice (not yours)',
    ownVoice: false,
    costModel: 'free',
    timeEstimateMinutes: 0,
  }),
});

/**
 * The effective voice for a video: Setup's voice with the per-video engine (pkg.voice.engine)
 * and any per-video ElevenLabs fields applied on top. Returns a NEW object; nothing is mutated.
 * If pkg has no voice field, returns the base voice from settings unchanged.
 */
export function voiceFor(settings, pkg) {
  const base = settings.production.voice;
  if (!pkg?.voice) return base;
  const { engine, elevenlabsVoiceId, elevenlabsModel } = pkg.voice;
  return {
    ...base,
    provider: engine,
    ...(elevenlabsVoiceId != null ? { elevenlabsVoiceId } : {}),
    ...(elevenlabsModel != null ? { elevenlabsModel } : {}),
  };
}

/**
 * Whether an engine is ready to use right now.
 * Returns { ready: boolean, missing: string[] } where each missing entry is a plain-English
 * reason shown directly in the UI (e.g. 'ElevenLabs API key not saved (Setup → Secrets)').
 * secrets.has() is synchronous (src/core/secrets.js).
 */
export function engineStatus(engineId, { settings, secrets, pkg = null } = {}) {
  const engine = VOICE_ENGINES[engineId];
  if (!engine) return { ready: false, missing: [`Unknown voice engine "${engineId}"`] };

  const missing = [];

  if (engineId === 'elevenlabs') {
    if (!secrets.has('elevenlabs_api_key')) {
      missing.push('ElevenLabs API key not saved (Setup → Secrets)');
    }
    // Voice ID: per-video takes priority, else Setup's voice
    const voice = voiceFor(settings, pkg);
    if (!voice.elevenlabsVoiceId) {
      missing.push('ElevenLabs voice ID not set (Setup → Voice)');
    }
  } else if (engineId === 'indicf5' || engineId === 'voxcpm2') {
    if (!secrets.has('kaggle_api_token')) {
      missing.push('Kaggle API token not saved (Setup → Secrets)');
    }
    // Reference clip and transcript are checked at job time (they are stored as assets, not settings)
  }
  else if (engineId === 'zonos') missing.push(...zonosTools().missing);
  // kokoro requires nothing beyond the model file, which is checked inside runKokoro

  return { ready: missing.length === 0, missing };
}

/**
 * Estimate voice generation for a package: total character count, ElevenLabs credits (= chars,
 * about 1 per character), and wall-clock time in minutes from the engine table.
 * Uses speechText() so the estimate matches what tts.js actually sends.
 */
export function estimateVoice(engineId, pkg) {
  const chars = pkg.scenes.reduce((n, s) => n + speechText(s.narration).length, 0);
  const minutes = VOICE_ENGINES[engineId]?.timeEstimateMinutes ?? 0;
  return {
    chars,
    ...(engineId === 'elevenlabs' ? { credits: chars } : {}),
    minutes,
  };
}
