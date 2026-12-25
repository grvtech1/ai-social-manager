// A voice he records inside the app says which script version he was reading. The server decides what that is worth:
// only a version of THIS video whose spoken words are the current ones gives a fingerprint, so Make treats the recording like a voice made for
// that script, and shows a mismatch as soon as the spoken text changes. Anything else is kept without a fingerprint.
import { voiceTextFingerprint } from './voice-candidates.js';

export const STAMP_SOURCE = 'record-screen';

const NOT_CURRENT = 'The script changed while you were recording, so this recording is kept but not tied to the script. Record it again to read the new one.';
const NOT_THIS_VIDEO = 'The script you were reading could not be found for this video, so this recording is kept but not tied to the script. Record it again.';

const scenesOf = (row) => {
  try { const scenes = JSON.parse(row?.package_json)?.scenes; return Array.isArray(scenes) ? scenes : null; } catch { return null; }
};

/**
 * `{ meta, note? }` to merge into the asset's meta_json. No version id, or no video, means nothing to say.
 * What counts is what is SPOKEN: each save of a voice makes a new version, so the version he read may no longer be the newest
 * while its words are exactly the current ones. The fingerprint of the read words must equal that of the current version.
 */
export function readStamp(db, contentId, versionId) {
  const id = String(versionId ?? '').trim();
  if (!id || !contentId) return { meta: {} };
  const item = db.get('SELECT current_version_id FROM content_items WHERE id = ?', contentId);
  const row = db.get('SELECT id, package_json FROM content_versions WHERE id = ? AND content_id = ?', id, contentId);
  const kept = { readFrom: STAMP_SOURCE, readVersionId: id };
  const read = scenesOf(row);
  if (!item || !read) return { meta: kept, note: NOT_THIS_VIDEO };
  const current = item.current_version_id === row.id ? read : scenesOf(db.get('SELECT package_json FROM content_versions WHERE id = ?', item.current_version_id));
  const fingerprint = voiceTextFingerprint(read);
  if (!current || voiceTextFingerprint(current) !== fingerprint) return { meta: kept, note: NOT_CURRENT };
  return { meta: { ...kept, narrationFingerprint: fingerprint } };
}
