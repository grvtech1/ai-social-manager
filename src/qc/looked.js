// "I checked it" belongs to the file, not to one row: the same bytes (content hash) in another video are not asked about
// again. A file with other bytes is always asked. Nothing is written here: only his own tick sets privacy_checked.

import { getSettings } from '../core/settings.js';

/** Has he ticked this file (an assets row with privacy_checked and sha256), here or under another id? */
export function lookedAt(db, row) {
  if (!row) return false;
  if (row.privacy_checked) return true;
  if (!row.sha256) return false;
  const ticked = db.get("SELECT kind FROM assets WHERE sha256 = ? AND privacy_checked = 1 ORDER BY (kind = 'screen_recording') LIMIT 1", row.sha256);
  if (!ticked) return false;
  // A recording goes out as its own blurred copy. With blur switched off another upload of the same bytes would go out
  // bare, so there its tick stays its own.
  return ticked.kind !== 'screen_recording' || getSettings(db).production.screenTutorial.privacyBlur === true;
}
