// The database side of the effects carry: what happens to a video's effects timeline when a NEW version is made.
// addVersion (the only writer of versions, so all its callers) calls planEffectsCarry before the insert and
// saveEffectsCarry after it, inside its own transaction. Neither ever throws: a version is always made.
//   whose effects  a restored version's own, else the version before (as a draft when it is a restore); an import /
//                  reels.render version is a baked video with no app effects, so it carries nothing and makes no row.
//   what happens   the pure rule in carry.js; approved only when the spoken words are provably the same, else a draft that
//                  the note "effects need a re-check" tells the owner about (the version's change note, shown in Versions).
//   on any error   the old moves are copied as they were as a draft, with the same note and an audit row.
import { newId, nowIso, parseJson } from '../core/util.js';
import { isBakedCreator } from '../content/baked.js';
import { carryTimeline, countChanges } from './carry.js';

export const RECHECK_NOTE = 'Effects need a re-check';
export const PICTURES_NOTE = 'Effects need a re-check: the pictures changed';

const noTable = (error) => /no such table/i.test(String(error?.message));

const timelineRow = (db, contentId, versionId) => db.get("SELECT * FROM move_timelines WHERE content_id = ? AND version_id = ? AND status IN ('approved', 'draft')", contentId, versionId);

function pickSource(db, contentId, previousId, restoredFromId) {
  const own = restoredFromId ? timelineRow(db, contentId, restoredFromId) : null;
  if (own) return { row: own, fromVersionId: restoredFromId, restore: false };
  const before = previousId ? timelineRow(db, contentId, previousId) : null;
  return before ? { row: before, fromVersionId: previousId, restore: Boolean(restoredFromId) } : null;
}

function carried(db, { row, fromVersionId, restore }, nextPackage) {
  const moves = parseJson(row.moves_json, null);
  if (!Array.isArray(moves)) throw new Error('The saved effects timeline cannot be read');
  const oldPackage = parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', fromVersionId)?.package_json, null);
  const result = carryTimeline({ status: row.status, moves }, { oldPackage, newPackage: nextPackage });
  const status = restore ? 'draft' : result.status; // going back to an older version is never approved on its own
  const recheck = row.status === 'approved' && status === 'draft';
  const counts = countChanges(result.changes);
  const estimated = result.estimated ? { estimated: true } : {}; // after a cut the counts come from the script, not from a render
  return {
    fromVersionId, status, recheck, counts, failure: null, director: row.director, movesJson: JSON.stringify(result.timeline.moves), pictures: result.picturesChanged,
    checksJson: JSON.stringify([{ check: 'carry', fromVersionId, ...(result.picturesChanged ? { reason: 'pictures_changed' } : {}), ...estimated, ...counts, changes: result.changes.filter((c) => c.kind !== 'kept') }]),
    effects: { changes: result.changes, recheck, ...estimated },
  };
}

function failed(source, error) {
  const fromVersionId = source?.fromVersionId ?? null;
  const recheck = source ? source.row.status === 'approved' : true; // a draft was never approved: nothing is lost (a row nobody could read: say so)
  return {
    fromVersionId, status: 'draft', recheck, counts: null, failure: String(error?.message ?? error).slice(0, 300), director: source?.row.director ?? 'baseline',
    movesJson: source?.row.moves_json ?? null, checksJson: JSON.stringify([{ check: 'carry', fromVersionId, failed: true, note: RECHECK_NOTE }]),
    effects: { changes: [], recheck },
  };
}

/**
 * What the new version's effects row will be, or null when nothing is carried. { status, recheck, movesJson, ..., effects }
 * where `effects` ({ changes, recheck }) is what the diff engine shows for it. Reads only; never throws.
 */
export function planEffectsCarry(db, { contentId, previousId = null, restoredFromId = null, nextPackage, createdBy }) {
  if (isBakedCreator(createdBy)) return null;
  let source = null;
  try {
    source = pickSource(db, contentId, previousId, restoredFromId);
    return source ? carried(db, source, nextPackage) : null;
  } catch (error) {
    return noTable(error) ? null : failed(source, error);
  }
}

/**
 * What making a version of `nextPackage` now would do to the effects of the current version, as the `effects` of the diff
 * context ({ changes, recheck }); null when there is nothing to carry. Reads only: no row, no audit line.
 */
export function previewEffectsCarry(db, contentId, nextPackage) {
  const previousId = db.get('SELECT current_version_id FROM content_items WHERE id = ?', contentId)?.current_version_id ?? null;
  return planEffectsCarry(db, { contentId, previousId, nextPackage, createdBy: 'owner' })?.effects ?? null;
}

/** The version's change note with the re-check line when the effects need one. */
export function noteWithCarry(note, plan) {
  if (!plan?.recheck) return note;
  const line = plan.pictures ? PICTURES_NOTE : RECHECK_NOTE;
  return note ? `${note} — ${line.toLowerCase()}` : line;
}

function insertOnce(db, plan, { contentId, versionId }) {
  if (db.get('SELECT id FROM move_timelines WHERE content_id = ? AND version_id = ?', contentId, versionId)) return false;
  const now = nowIso();
  db.run('INSERT INTO move_timelines (id, content_id, version_id, status, director, moves_json, checks_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', newId('mvt'), contentId, versionId, plan.status, plan.director, plan.movesJson, plan.checksJson, now, now);
  return true;
}

/** The row could not be written: the version's note must still tell him (the audit line records why). */
function noteRecheck(db, versionId) {
  try {
    db.run("UPDATE content_versions SET change_note = CASE WHEN change_note IS NULL OR change_note = '' THEN ? ELSE change_note || ' — ' || ? END WHERE id = ?", RECHECK_NOTE, RECHECK_NOTE.toLowerCase(), versionId);
  } catch { /* the audit line below is then the only record */ }
}

/** Write the plan's row for the new version, once (a second call changes nothing), and the audit line. Never throws. */
export function saveEffectsCarry(db, plan, { contentId, versionId, actor = 'system' }) {
  if (!plan) return false;
  let failure = plan.failure;
  let saved = false;
  if (plan.movesJson !== null) {
    try {
      saved = insertOnce(db, plan, { contentId, versionId });
      if (!saved) return false;
    } catch (error) {
      if (db.raw?.isTransaction === false) throw error; // SQLite gave up the whole transaction (a full disk): nothing after it may write on its own
      failure = String(error?.message ?? error).slice(0, 300);
      if (!plan.recheck) noteRecheck(db, versionId);
    }
  }
  try {
    db.audit(actor, 'moves.carry', contentId, { fromVersionId: plan.fromVersionId, versionId, status: plan.status, ...plan.counts, ...(failure ? { failure } : {}) });
  } catch { /* the version must still be made: a log that cannot be written fails the next audit of this transaction anyway */ }
  return saved;
}
