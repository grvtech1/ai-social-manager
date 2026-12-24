// Which finished reel (a render filed from outside the app's own render, `timings.imported`) stands for a version. Its stored
// fingerprint is about the file, so it can never match a version's: what is compared is the version it belongs to, through the same
// fingerprint input as the app's own videos, both worked out now, so a change in Setup since the import counts for neither.
import { parseJson } from '../core/util.js';

export const isFinishedRender = (render) => Boolean(parseJson(render?.timings_json, null)?.imported);

/**
 * The finished reel made from the same inputs as `version`, or null. The newest render of those inputs decides: a render the app
 * made later (he asked for it) stands in as before, and an older reel never comes back in its place. Its file may be gone: the
 * caller checks. `inputsOf(version, at)`: the version's fingerprint as of the time `at` (null = now), or null when it cannot be read.
 */
export function finishedRenderFor(db, version, inputsOf) {
  const rows = db.all("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded' ORDER BY created_at DESC, rowid DESC", version.content_id);
  if (!rows.some(isFinishedRender)) return null; // the app's own videos: nothing more is read
  const now = inputsOf(version, null);
  if (!now) return null;
  const newest = rows.find((row) => {
    const made = db.get('SELECT * FROM content_versions WHERE id = ?', row.version_id);
    const pkg = parseJson(made?.package_json, null);
    return pkg !== null && inputsOf({ ...made, package: pkg }, row.created_at) === now;
  });
  return newest && isFinishedRender(newest) ? newest : null;
}
