// Whether the first edit was right, in counts only (none of his words): how he listened (one audit row per listening),
// and how the video he approved differs from the edit he was given (read from the saved versions). Shown nowhere yet.
import { isFirstEdit } from './recording-package.js';
import { parseJson } from '../core/util.js';

const HEARD = 'editor.first.heard';

/** One listening: { kind, lines, heard, kept, cut, seconds, ended }. */
export const logHeard = (db, contentId, counts) => db.audit('owner', HEARD, contentId, counts);

const linesOf = (plan) => new Map((plan.lines ?? []).map((l) => [l.id, l.status]));
const tally = (rows, key) => rows.reduce((out, r) => ({ ...out, [key(r)]: (out[key(r)] ?? 0) + 1 }), {});

/** What became of the first edit's lines in another plan of the same video: per reason, { offered, out }. */
export function differenceOf(first, now) {
  const status = linesOf(now);
  const gone = (id) => status.get(id) !== 'kept';
  const count = (rows, key) => { const [all, out] = [tally(rows, key), tally(rows.filter((r) => gone(r.lineId)), key)]; return Object.fromEntries(Object.entries(all).map(([k, n]) => [k, { offered: n, out: out[k] ?? 0 }])); };
  const known = new Set([...(first.cuts ?? []), ...(first.marks ?? [])].map((r) => r.lineId));
  return {
    cuts: count(first.cuts ?? [], (r) => r.why),
    asked: count(first.marks ?? [], (r) => r.ask),
    otherLinesOut: (first.lines ?? []).filter((l) => l.status === 'kept' && !known.has(l.id) && gone(l.id)).length,
  };
}

/** { heard: [counts], approved: differenceOf() | null } of one video; null when it never had a first edit. */
export function firstEditReport(db, contentId) {
  const plan = (row) => parseJson(row?.package_json, {})?.takePlan;
  const first = db.all('SELECT package_json FROM content_versions WHERE content_id = ? AND created_by = \'system\' ORDER BY version_no DESC', contentId).map(plan).find(isFirstEdit);
  if (!first) return null;
  const approved = plan(db.get("SELECT v.package_json FROM approvals a JOIN content_versions v ON v.id = a.version_id WHERE a.content_id = ? AND a.decision = 'approved' AND a.revoked_at IS NULL ORDER BY a.created_at DESC", contentId));
  return {
    heard: db.all('SELECT details_json FROM audit_log WHERE action = ? AND target = ? ORDER BY id', HEARD, contentId).map((r) => parseJson(r.details_json, {})),
    approved: approved ? differenceOf(first, approved) : null,
  };
}
