// UI strings for the VoxCPM2 voice engine features.
// Isolated here so they can be merged into public/js/strings.js at release.
// No Hinglish in this file; all text is plain English (app rule, Oct 2026).

/**
 * Short chip labels shown next to each voice take in the Sounds step.
 * Keyed by the engine id stored in voice_runs.engine.
 */
export const ENGINE_CHIP_LABEL = Object.freeze({
  voxcpm2: 'VoxCPM2',
  indicf5: 'IndicF5',
  zonos: 'ZONOS',
  elevenlabs: 'ElevenLabs',
  kokoro: 'Kokoro',
  upload: 'Upload',
  sapi: 'Windows voice',
  piper: 'Piper',
  openai: 'OpenAI',
});

/**
 * Returns the short display label for a voice engine chip.
 * Falls back to the raw engine id for any engine not in the table.
 */
export function engineChipLabel(engine) {
  return ENGINE_CHIP_LABEL[engine] ?? 'Unknown';
}

/**
 * Returns a user-friendly version of a voice run error message.
 *
 * When the server refused the run because the model weights hash did not match
 * the pinned value, the original message already explains the problem in plain
 * English.  This function appends a brief action step so the user knows exactly
 * what to do next.
 *
 * All other messages pass through unchanged.
 */
export function friendlyRunError(message) {
  if (!message) return message;
  if (/unexpected model file/i.test(message)) {
    return message + ' To fix this: open the video, go to AI voice video and run the voice again.';
  }
  return message;
}
