// "I checked it" belongs to the file, not to one row: the same bytes (content hash) in another video are not asked about
// again. A file with other bytes is always asked. Nothing is written here: only his own tick sets privacy_checked.

/** Has he ticked this file (an assets row with privacy_checked and sha256), here or under another id? */
export function lookedAt(db, row) {
  if (!row) return false;
  if (row.privacy_checked) return true;
  if (!row.sha256) return false;
  // A screen recording's tick is its own: it vouched for that upload's blurred copy, and another upload of the same
  // bytes can go out as the bare original.
  return Boolean(db.get("SELECT 1 AS yes FROM assets WHERE sha256 = ? AND privacy_checked = 1 AND kind != 'screen_recording' LIMIT 1", row.sha256));
}
