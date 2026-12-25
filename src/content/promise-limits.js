// What a page's promise (the keys of src/content/record-truth.js: camera "sound|cloud", voice "heard|cloud|makes") forbids a later render:
// the render job carries these limits, so a setting switched on after the promise cannot send his recording to the cloud or his voice to Deepgram.
// Leaf module (no imports): the render path and the join path both use it.

/** { noCloud?, noDeepgram? } for the keys he was promised under. No promise: no limit. */
export function limitsOf(kind, promises) {
  const keys = Array.isArray(promises) ? promises : [];
  const out = {};
  if (keys.some((k) => k.split('|')[1] !== 'true')) out.noCloud = true; // any take promised "this laptop": the render stays here
  if (kind === 'audio_narration' && keys.some((k) => k.split('|')[0] !== 'deepgram')) out.noDeepgram = true;
  return Object.freeze(out);
}

/** The settings a render job works with: with noDeepgram, timing "deepgram" becomes this laptop's own (a copy; the settings are not changed). */
export function renderSettings(settings, { noDeepgram = false } = {}) {
  if (!noDeepgram || settings.production?.timing?.method !== 'deepgram') return settings;
  return { ...settings, production: { ...settings.production, timing: { ...settings.production.timing, method: 'whisper' } } };
}
