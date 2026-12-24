// v2.2 P05 Performance rule: the statistics behind scripts/acceptance/playback-measure.mjs. Pure: no browser, no file, no
// clock, and no input is changed.
//
// The rule (AI-PopUp Claude Master Prompt v2.2, "Performance"): "Measure 50 warm seeks and three 10-second section runs.
// Report p95 seek, dropped frames, median preview and peak disk. Targets are <=250 ms, under 2% and <=20 s respectively."
// This module covers the first two. A seek that never lands is a failure: it stays in the count, it is the worst rank, and
// a max or p95 that falls on it is null ("never landed"), never a smaller number taken from the seeks that did land.

export const LIMITS = Object.freeze({ seekP95Ms: 250, dropShare: 0.02 });
/** Fewer samples than this: p95 is shown but a pass is not claimed. */
export const MIN_FOR_P95 = 20;

const count = (map, key) => ({ ...map, [key]: (map[key] ?? 0) + 1 });
const isMs = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;

/** Nearest-rank percentile (p in 0..100) of values sorted ascending; null for none. */
export function percentile(sorted, p) {
  if (!Array.isArray(sorted) || sorted.length === 0) return null;
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
  return sorted[rank - 1];
}

/** One raw sample as { ok: true, ms } or { ok: false, reason }. A bare number is a landed time. */
function readSample(raw) {
  if (raw === null || raw === undefined) return { ok: false, reason: 'missing' };
  if (typeof raw === 'number') return isMs(raw) ? { ok: true, ms: raw } : { ok: false, reason: 'invalid' };
  if (typeof raw !== 'object') return { ok: false, reason: 'invalid' };
  if (raw.ok === true) return isMs(raw.ms) ? { ok: true, ms: raw.ms } : { ok: false, reason: 'invalid' };
  return { ok: false, reason: typeof raw.reason === 'string' && raw.reason !== '' ? raw.reason : 'failed' };
}

/**
 * Seek times -> { planned, count, landed, failed, failures: { reason: n }, p50Ms, p95Ms, maxMs, p95Reliable, limitMs, verdict }.
 * raw: [{ ok: true, ms } | { ok: false, reason } | number]; planned: how many seeks were meant to happen (default: the
 * number given). Seeks that were meant to happen and are not in raw count as failures called "missing".
 * Verdict: FAIL (a failure, or a p95 over the limit), TOO FEW (under MIN_FOR_P95 samples and nothing failing), NO DATA, PASS.
 */
export function summarizeSeeks(raw, { planned = null, limitMs = LIMITS.seekP95Ms } = {}) {
  const given = Array.isArray(raw) ? raw : [];
  const total = Math.max(given.length, Number.isInteger(planned) && planned > 0 ? planned : 0);
  const samples = [...given.map(readSample), ...Array.from({ length: total - given.length }, () => ({ ok: false, reason: 'missing' }))];
  const times = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
  const failures = samples.filter((s) => !s.ok).reduce((acc, s) => count(acc, s.reason), {});
  // A failed seek is the slowest there is: it sits after every landed one.
  const ranked = [...times, ...Array.from({ length: total - times.length }, () => Number.POSITIVE_INFINITY)];
  const at = (p) => { const v = percentile(ranked, p); return v === null || !Number.isFinite(v) ? null : v; };
  const failed = total - times.length;
  const p95Ms = at(95);
  return {
    planned: total, count: total, landed: times.length, failed, failures,
    p50Ms: at(50), p95Ms, maxMs: at(100), p95Reliable: total >= MIN_FOR_P95, limitMs,
    verdict: seekVerdict({ total, failed, p95Ms, limitMs }),
  };
}

function seekVerdict({ total, failed, p95Ms, limitMs }) {
  if (total === 0) return 'NO DATA';
  if (failed > 0 || p95Ms === null || p95Ms > limitMs) return 'FAIL';
  return total < MIN_FOR_P95 ? 'TOO FEW' : 'PASS';
}

/** A section run's counters when the browser really gave them: dropped and total whole numbers, total above 0, dropped within total. */
const counted = (r) => Number.isInteger(r?.dropped) && Number.isInteger(r?.total) && r.total > 0 && r.dropped >= 0 && r.dropped <= r.total;

/**
 * Section runs -> { runs, measured, failed, failures, unsupported, dropped, total, share, perRun, limit, verdict }.
 * runs: [{ ok: true, dropped, total } | { ok: false, reason }], dropped/total being the deltas over that run
 * (getVideoPlaybackQuality). share = dropped / total over all measured runs; the rule asks for under the limit, so equal fails.
 * A run that never finished is a failed run (verdict FAIL). Runs without usable counters are "unsupported" (verdict
 * UNSUPPORTED when no run has any), never a pass.
 */
export function summarizeDrops(runs, { limit = LIMITS.dropShare } = {}) {
  const given = Array.isArray(runs) ? runs : [];
  const failedRuns = given.filter((r) => r && r.ok === false);
  const failures = failedRuns.reduce((acc, r) => count(acc, typeof r.reason === 'string' && r.reason !== '' ? r.reason : 'failed'), {});
  const perRun = given.map((r) => (r && r.ok !== false && counted(r) ? { dropped: r.dropped, total: r.total, share: r.dropped / r.total } : null));
  const measured = perRun.filter(Boolean);
  const dropped = measured.reduce((n, r) => n + r.dropped, 0);
  const total = measured.reduce((n, r) => n + r.total, 0);
  const share = total > 0 ? dropped / total : null;
  const unsupported = given.length - measured.length - failedRuns.length;
  return {
    runs: given.length, measured: measured.length, failed: failedRuns.length, failures, unsupported, dropped, total, share, perRun, limit,
    verdict: dropVerdict({ runs: given.length, measured: measured.length, failed: failedRuns.length, share, limit }),
  };
}

function dropVerdict({ runs, measured, failed, share, limit }) {
  if (runs === 0) return 'NO DATA';
  if (failed > 0 || (share !== null && share >= limit)) return 'FAIL';
  return measured === 0 ? 'UNSUPPORTED' : 'PASS';
}

/** A small seeded generator (mulberry32): the same seed always gives the same numbers in [0, 1). */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * `count` seek times (seconds, 3 decimals) inside [margin, duration - margin], each at least `minGap` s from the one
 * before it (a seek that stays in place measures nothing). Fixed by the seed, so two runs ask for the same frames.
 */
export function seekPositions({ seed, count: n, duration, margin = 0.5, minGap = 1 }) {
  if (!Number.isInteger(n) || n < 1) throw new Error('seekPositions: count must be a whole number of at least 1');
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('seekPositions: duration must be a number of seconds above 0');
  const span = duration - 2 * margin;
  if (span < 2 * minGap) throw new Error(`seekPositions: the video is too short (${duration} s) for seeks ${minGap} s apart`);
  const next = seeded(Number.isInteger(seed) ? seed : 1);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    let t = null;
    for (let tries = 0; tries < 200 && t === null; tries += 1) {
      const c = Math.round((margin + next() * span) * 1000) / 1000;
      if (out.length === 0 || Math.abs(c - out[out.length - 1]) >= minGap) t = c;
    }
    if (t === null) throw new Error('seekPositions: the video is too short to place the seeks apart');
    out.push(t);
  }
  return out;
}

/** One verdict from several: FAIL if any fails; PASS only when every one passes; else INCOMPLETE (something was not measured). */
export function overallVerdict(verdicts) {
  const v = Array.isArray(verdicts) ? verdicts : [];
  if (v.includes('FAIL')) return 'FAIL';
  return v.length > 0 && v.every((x) => x === 'PASS') ? 'PASS' : 'INCOMPLETE';
}
