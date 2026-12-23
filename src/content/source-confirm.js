// A video's sources as the re-check last found them, and his "the page still says this" for one it flagged, on the
// video itself (18 Oct 2026: a flag could only be cleared in Ideas → Evidence, away from the video it held back).
import { getItem, currentVersion } from './store.js';
import { regenerate } from './produce.js';
import { setEvidenceStatus } from '../research/evidence.js';
import { textStateOf } from '../research/source-words.js';
import { AppError, conflict, invalid } from '../core/errors.js';
import { nowIso } from '../core/util.js';

// A source he may confirm: one the re-check marked changed, or one he marked disputed himself. A removed page
// (retracted) needs its source replaced, not a confirmation.
const CONFIRMABLE = new Set(['changed', 'disputed']);

/**
 * Each source of the current version with its evidence's state: [{ sourceId, evidenceId, status, note, checkedAt,
 * text: 'full'|'cut'|'none', confirmable }] (no evidence: status null). The page text itself stays on the server.
 */
export function sourceChecks(db, pkg) {
  return (pkg?.sources ?? []).map((s) => {
    const ev = s.evidenceId
      ? db.get('SELECT status, check_note, last_checked_at, LENGTH(excerpt) AS n, LENGTH(TRIM(COALESCE(excerpt, \'\'))) AS kept FROM evidence WHERE id = ?', s.evidenceId)
      : null;
    if (!ev) return { sourceId: s.id, evidenceId: s.evidenceId ?? null, status: null, note: null, checkedAt: null, text: 'none', confirmable: false };
    return { sourceId: s.id, evidenceId: s.evidenceId, status: ev.status, note: ev.check_note, checkedAt: ev.last_checked_at, text: textStateOf(ev.n ?? 0, !ev.kept), confirmable: CONFIRMABLE.has(ev.status) };
  });
}

/**
 * He read the page: it still says what the video cites. The source is active again and the checks run again. Source ids are only places in a
 * list, so `expectedVersionId` (optional: older callers send none) is the version he read: another one now is refused.
 */
export function confirmSource(db, contentId, sourceId, { expectedVersionId = null } = {}) {
  const item = getItem(db, contentId);
  if (expectedVersionId != null && item.current_version_id !== String(expectedVersionId)) {
    throw new AppError('version_stale', 'This video changed since you opened it. Reload to see the latest version.', { status: 409 });
  }
  if (['uploading', 'published'].includes(item.state)) throw conflict('This video is already going out or out', 'Nothing to confirm now.');
  const pkg = currentVersion(db, contentId)?.package;
  const source = pkg?.sources.find((s) => s.id === sourceId);
  if (!source?.evidenceId) throw invalid('That source has no captured page to confirm');
  const before = sourceChecks(db, { sources: [source] })[0];
  if (!before.confirmable) throw invalid(before.status === 'retracted' ? 'That page is gone: replace the source instead' : 'That source is not flagged: nothing to confirm');
  db.tx(() => {
    setEvidenceStatus(db, source.evidenceId, 'active', `You confirmed on ${nowIso().slice(0, 10)} that the page still says what this video cites`);
    db.audit('owner', 'evidence.confirm', source.evidenceId, { contentId, sourceId, was: before.status });
  });
  return { source: sourceChecks(db, { sources: [source] })[0], job: regenerate(db, contentId, 'qc') };
}
