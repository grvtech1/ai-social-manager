// One decision per Apply. A redo branch may have gone away by the time Apply runs.
// Keep the marker on the existing audit trail so undo -> edit and trimmed history
// still count. No transcript, command or draft snapshots in the result.
const decisionEvents = "action IN ('editor.apply','editor.restore','editor.reset','editor.cleanup.applied')" +
  " OR (action IN ('editor.batch','editor.undo','editor.redo') AND json_extract(details_json, '$.kind') IN ('cleanup','cleanup-undo'))";
const lastEvent = (db, id) => db.get(
  "SELECT action, json_extract(details_json, '$.kind') AS kind FROM audit_log WHERE target = ? AND (" +
  decisionEvents + ') ORDER BY id DESC LIMIT 1', id);
export function recordCleanupApply(db, id, draft) {
  const event = lastEvent(db, id);
  if (!event?.kind) return;
  const applied = draft.history.filter(h => h.applied);
  const undone = event.kind === 'cleanup-undo';
  const kept = !undone && applied.at(-1)?.kind === 'cleanup';
  db.audit('owner', 'editor.cleanup.applied', id, {
    kept: Number(kept), changed: Number(!kept && !undone), undone: Number(undone),
  });
}

export function cleanupResetMarker(db, id) {
  return lastEvent(db, id)?.kind ? { kind: 'cleanup-undo' } : {};
}

export function cleanupPending(db, id) {
  return lastEvent(db, id)?.kind === 'cleanup';
}

export function cleanupReport(db) {
  // An undo is provisional until Apply. The newest event per video replaces it on redo or Apply.
  const counts = db.get(`WITH latest AS (
      SELECT target, MAX(id) AS id FROM audit_log WHERE ${decisionEvents} GROUP BY target
    ), decisions AS (
      SELECT json_extract(details_json, '$.kept') AS kept, json_extract(details_json, '$.changed') AS changed,
        json_extract(details_json, '$.undone') AS undone FROM audit_log WHERE action='editor.cleanup.applied'
      UNION ALL
      SELECT 0, 0, 1 FROM audit_log JOIN latest USING (id) WHERE json_extract(details_json, '$.kind')='cleanup-undo'
    )
    SELECT COUNT(*) AS total, COALESCE(SUM(kept),0) AS kept, COALESCE(SUM(changed),0) AS changed,
      COALESCE(SUM(undone),0) AS undone FROM decisions`);
  return { ...counts, keptPct: counts.total ? 100 * counts.kept / counts.total : null };
}
