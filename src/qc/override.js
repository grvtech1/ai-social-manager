// QC override: which taste-based checks he can name his way past, and the helpers every gate uses.
//
// OVERRIDABLE is a closed allowlist. Every check NOT in it is blocking by default — including every
// check added in future. That default-deny rule means privacy.*, assets.rights, claims.*, sources.*,
// content.no_fake_experience, language.hype, disclosure.ai, demo.present (a claimed live test with no recording of it:
// honesty, not taste), content.placeholders, package.valid, metadata.limits, video.duration/present/format/faststart/
// size, audio.intelligible and human.only are never overridable without an explicit code change and review.
import crypto from 'node:crypto';
import { invalid } from '../core/errors.js';

/**
 * Taste-based checks he may override with a named reason.
 * Anything not in this set is a safety, honesty, platform, rights or file-integrity rule and must be fixed.
 */
export const OVERRIDABLE = Object.freeze(new Set([
  'hook.matches',     // scene 1 does not open with the recommended hook (his own opener may be better)
  'content.takeaway', // no scene marked "takeaway" (the lesson may sit elsewhere)
  'content.cta',      // not exactly one CTA scene
  'series.length',    // the length breaks the series' usual promise
  'captions.fit',     // captions past the caption area: his eyes decide whether they still read
  'slides.fit',       // on-screen text past the safe area: the same
  'audio.clipping',   // a sample peak at 0 dB (a loud moment he may accept)
  'critic.loudness',  // the finished sound off the -14 LUFS target, a peak or a dropout he may accept
  'critic.broll',     // a white band beside a captured page
  'critic.story',     // script lines missing from the video that he had not left out: overriding = fine without them
]));

// A report marked failed with no failing check in it (an older, restored or edited row; a creator check rewritten to
// manual): there is nothing he could name his way past, so it always blocks.
export const UNEXPLAINED_FAIL = 'qc.unexplained_fail';
const unexplained = (qc) => qc.result === 'fail' && !qc.checks.some((c) => c.status === 'fail');

// What an override was given for: the check and the words of its finding. The same check failing another way (six
// missing lines where he accepted one) is a finding he has not seen, so the override does not cover it.
const findingOf = (c) => crypto.createHash('sha256').update(`${c.id}\n${c.detail ?? ''}`).digest('hex').slice(0, 16);

// A reason is his words: control and invisible format characters do not count, and it needs three letters or digits.
const cleanReason = (r) => r.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
const LETTERS_OR_DIGITS = /[\p{L}\p{N}]/gu;

/**
 * Validate override entries against the current QC report.
 * Returns a normalised, de-duplicated `[{ id, reason, finding }]`.
 * Throws `invalid()` (422) when:
 *   – an entry's id or reason is not text,
 *   – an id is not a currently failing check on this QC, or is not in OVERRIDABLE,
 *   – the reason has fewer than 3 letters or digits, or is over 300 characters (after cleaning).
 */
export function validateOverrides(qc, overrides) {
  if (!Array.isArray(overrides) || overrides.length === 0) return [];
  const fails = new Map(qc.checks.filter((c) => c.status === 'fail').map((c) => [c.id, c]));
  const seen = new Set();
  const out = [];
  for (const o of overrides) {
    if (typeof o?.id !== 'string' || typeof o?.reason !== 'string') throw invalid('Each override needs a check id and a reason, both as text');
    const id = o.id.trim();
    if (seen.has(id)) continue; // silently de-duplicate
    const check = fails.get(id);
    if (!check) throw invalid(`"${id}" is not a currently failing check on this QC report and cannot be overridden`);
    if (!OVERRIDABLE.has(id)) throw invalid(`"${id}" cannot be overridden — it must be fixed (privacy, rights, honesty, platform rule or file integrity)`);
    const reason = cleanReason(o.reason);
    if (reason.length > 300 || (reason.match(LETTERS_OR_DIGITS) ?? []).length < 3) {
      throw invalid(`The reason for "${id}" needs at least 3 letters or digits, and 300 characters at most`);
    }
    seen.add(id);
    out.push({ id, reason, finding: findingOf(check) });
  }
  return out;
}

/**
 * The ids of failing checks that no override covers, plus UNEXPLAINED_FAIL for a report failed with no failing check.
 * An override covers a fail only when its id is allowlisted and it was given for this very finding (even one read back
 * from a stored approval, whatever wrote it).
 */
export function blockingFails(qc, overrides) {
  const covered = new Set((overrides ?? []).filter((o) => OVERRIDABLE.has(o?.id) && typeof o.finding === 'string').map((o) => `${o.id}:${o.finding}`));
  const fails = qc.checks.filter((c) => c.status === 'fail' && !covered.has(`${c.id}:${findingOf(c)}`)).map((c) => c.id);
  return unexplained(qc) ? [...fails, UNEXPLAINED_FAIL] : fails;
}

/**
 * Full readiness check used by every gate (export, publisher, reviewRequired flag).
 * Returns `{ ok, blocking, unacknowledged }`.
 *   ok             — true when nothing blocks (all fails overridden, all warn/manual acknowledged)
 *   blocking       — ids of fail checks not covered by an override (and UNEXPLAINED_FAIL)
 *   unacknowledged — ids of warn/manual checks not in acknowledged
 */
export function qcCleared(qc, { acknowledged = [], overrides = [] } = {}) {
  if (!qc) return { ok: false, blocking: [], unacknowledged: [] };
  const ack = new Set(acknowledged);
  const blocking = blockingFails(qc, overrides);
  const unacknowledged = qc.checks
    .filter((c) => (c.status === 'warn' || c.status === 'manual') && !ack.has(c.id))
    .map((c) => c.id);
  return { ok: blocking.length === 0 && unacknowledged.length === 0, blocking, unacknowledged };
}
