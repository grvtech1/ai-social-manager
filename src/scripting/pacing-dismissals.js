// P10 E2: what the creator did with a pacing hint. One audit_log row per choice, NEVER edit_decisions (that table is copied whole
// into the AI learning ledger, and its writer swallows errors). No content version is made: a version would cancel an approval.
// The newest row of a key wins; "Not now" hides a hint for PACING.notNowHours of the SERVER's clock (the row's own `at` against
// Date.now() here in JS, never SQLite's 'now'), the other two choices never expire.
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { PACING } from './pacing.js';

export const ACTION = 'editor.pacing.dismiss';
export const REASONS = Object.freeze(['not_now', 'meant_still', 'need_time']);
const HOUR_MS = 3600 * 1000;
// audit_log has no index beyond its primary key and is never pruned, so every read stays inside the newest rows.
const WINDOW = 'id > (SELECT MAX(id) FROM audit_log) - ?';

const rowOf = (r) => ({ id: r.id, at: r.at, ...parseJson(r.details_json, {}) });
const stillHidden = (row, now) => row.reason !== 'not_now' || now - Date.parse(row.at) < PACING.notNowHours * HOUR_MS;

/** The keys of this video's hints that are hidden right now. One statement. */
export function dismissedKeys(db, contentId) {
  const rows = db.all(`SELECT id, at, details_json FROM audit_log WHERE ${WINDOW} AND action = ? AND target = ? ORDER BY id DESC`, PACING.auditWindowRows, ACTION, contentId);
  const newest = new Map();
  for (const r of rows.map(rowOf)) if (!newest.has(r.key)) newest.set(r.key, r);
  const now = Date.now();
  return new Set([...newest.values()].filter((r) => stillHidden(r, now)).map((r) => r.key));
}

/**
 * Keep a hint as it is: { key, sceneId, from, to, reason } -> { key, reason, written }. A second click with the same choice while it
 * still holds adds no row; a different choice, or "Not now" after its 72 h, adds a new one. A failed write throws (the hint stays).
 */
export function dismissHint(db, contentId, { key, sceneId, from, to, reason }) {
  if (!REASONS.includes(reason)) throw invalid('That reason is not one this screen offers');
  return db.tx((tx) => {
    const last = tx.get(`SELECT id, at, details_json FROM audit_log WHERE ${WINDOW} AND action = ? AND target = ? AND json_extract(details_json, '$.key') = ? ORDER BY id DESC LIMIT 1`, PACING.auditWindowRows, ACTION, contentId, key);
    if (last && rowOf(last).reason === reason && stillHidden(rowOf(last), Date.now())) return { key, reason, written: false };
    tx.audit('owner', ACTION, contentId, { key, sceneId, from, to, reason });
    return { key, reason, written: true };
  });
}
