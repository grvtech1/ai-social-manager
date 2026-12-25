// What a page's promise (the keys of src/content/record-truth.js: camera "sound|cloud", voice "heard|cloud|makes") forbids a later render:
// the render job carries these limits, so a setting switched on after the promise cannot send his recording to the cloud or his voice to Deepgram.
// The promise itself lives with the take: asset.meta_json.promise, written when the upload is stored. Every step that sends or renders reads it from the
// takes it works on, so no job payload has to carry it from one step to the next.
// Leaf module (it imports only core/util): the render path, the join path and the upload route all use it.
import { parseJson } from '../core/util.js';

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

/** Stores the key he was shown (or, with none, the server's own of that moment) with the asset. */
export function storePromise(db, assetId, key) {
  const row = db.get('SELECT meta_json FROM assets WHERE id = ?', assetId);
  if (row) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...parseJson(row.meta_json, {}), promise: key }), assetId);
}

/** The distinct promises stored with these takes of the video (all of its takes when takeIds is null). A take with none (an older upload) adds none. */
export function takePromises(db, contentId, takeIds = null) {
  const wanted = Array.isArray(takeIds) ? new Set(takeIds) : null;
  const rows = db.all("SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = 'take_video'", contentId);
  const keys = rows.filter((r) => !wanted || wanted.has(r.id)).map((r) => parseJson(r.meta_json, {}).promise).filter((k) => typeof k === 'string');
  return [...new Set(keys)];
}

/** The render limits of a join: from the promises of every take it uses, on top of any already worked out (a job queued before promises lived with the takes). */
export function renderLimitsFor(db, contentId, takeIds, earlier = null) {
  return Object.freeze({ ...(earlier ?? {}), ...limitsOf('take_video', takePromises(db, contentId, takeIds)) });
}
