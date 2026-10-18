// Calibration (editor plan Phase 3.4): how his QC ticks read, warning by warning. On every video he approved, each
// warning the checks raised is one observation: he approved the video with it as it was (ticked), or the video
// changed until it went away (fixed). The share he left as it was, with its Wilson score interval (95%), says how
// sure that is; a craft warning he nearly always leaves can be noted instead of asked, by a rule from the closed list
// (registry.js) that he confirms. Never a protected check, never honesty (claims, sources), never a fail.
import { parseJson } from '../core/util.js';
import { PROTECTED_CHECKS, RULES } from './registry.js';

// Before a mute is suggested: this many videos, and the low end of the 95% range at least this.
export const MIN_VIDEOS = 5;
export const MUTE_FROM = 0.6;
const Z = 1.96;
const r2 = (x) => Math.round(x * 100) / 100;

/** The Wilson score interval (95%) of k in n: { low, high } ({ 0, 1 } with nothing seen). Unrounded: decide on these. */
export function wilson(k, n, z = Z) {
  if (!n) return { low: 0, high: 1 };
  const p = k / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

// The mute rule of each check that has one (registry.js, kind qc_mute).
const muteRuleOf = new Map(Object.entries(RULES).filter(([, r]) => r.kind === 'qc_mute').map(([key, r]) => [r.check, key]));

/** One video's observations: [{ check, label, kind: 'leftAsIs' | 'fixed' }] from its QC reports (in order) and its approval. */
function observations(approval, reports) {
  const at = reports.findLastIndex((r) => r.render_id === approval.render_id);
  if (at < 0) return [];
  const approved = new Map(parseJson(reports[at].checks_json, []).map((c) => [c.id, c]));
  const ticked = new Set(parseJson(approval.acknowledged_json, []));
  const out = new Map();
  // Left as it was: a warning on the render he approved, ticked. A warning a rule already notes is not new evidence.
  for (const c of approved.values()) if (c.status === 'warn' && !c.muted && ticked.has(c.id)) out.set(c.id, { check: c.id, label: c.label, kind: 'leftAsIs' });
  // Fixed: a warning on an earlier check of the video (by order, not by clock) that the approved one passes on its own.
  for (const r of reports.slice(0, at)) {
    for (const c of parseJson(r.checks_json, [])) {
      const now = approved.get(c.id);
      if (c.status === 'warn' && !out.has(c.id) && now?.status === 'pass' && !now.muted) out.set(c.id, { check: c.id, label: c.label, kind: 'fixed' });
    }
  }
  return [...out.values()];
}

/**
 * Per warning met on approved videos (each video's latest standing approval): { check, label, videos, leftAsIs,
 * fixed, share, low, high (the 95% range, to two places), rule (its mute rule or null), protected, enough (videos to
 * say), suggested (a mute rule exists, enough videos, and the range's low end, unrounded, at MUTE_FROM or above) },
 * the most met first.
 */
export function qcCalibration(db) {
  const standing = "SELECT content_id, render_id, acknowledged_json FROM approvals WHERE decision = 'approved' AND revoked_at IS NULL AND render_id IS NOT NULL";
  const latest = new Map();
  for (const a of db.all(`${standing} ORDER BY created_at, rowid`)) latest.set(a.content_id, a);
  // Every QC report of those videos in one read, in the order they were made.
  const reportsOf = new Map();
  for (const r of db.all(`SELECT content_id, render_id, checks_json FROM qc_reports WHERE content_id IN (SELECT content_id FROM (${standing})) ORDER BY created_at, rowid`)) {
    reportsOf.set(r.content_id, [...(reportsOf.get(r.content_id) ?? []), r]);
  }
  const stats = new Map();
  for (const a of latest.values()) {
    for (const o of observations(a, reportsOf.get(a.content_id) ?? [])) {
      const s = stats.get(o.check) ?? { check: o.check, label: o.label, videos: 0, leftAsIs: 0, fixed: 0 };
      stats.set(o.check, { ...s, label: o.label ?? s.label, videos: s.videos + 1, [o.kind]: s[o.kind] + 1 });
    }
  }
  return [...stats.values()]
    .map((s) => {
      const range = wilson(s.leftAsIs, s.videos);
      const rule = muteRuleOf.get(s.check) ?? null;
      const guarded = PROTECTED_CHECKS.has(s.check);
      const enough = s.videos >= MIN_VIDEOS;
      return { ...s, share: r2(s.leftAsIs / s.videos), low: r2(range.low), high: r2(range.high), rule, protected: guarded, enough, suggested: Boolean(rule) && !guarded && enough && range.low >= MUTE_FROM };
    })
    .sort((a, b) => b.videos - a.videos || a.check.localeCompare(b.check));
}
