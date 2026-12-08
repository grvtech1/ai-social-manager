// Count active Kaggle voice runs (voice_runs + riso_voice_runs) against maxKaggleVoiceRuns.
// A new riso voice run can start only when the combined total is below the limit (default 2).
// Both tables are counted: they share the same two Kaggle GPU slots.
//
// voice_runs active states (content voice pipeline):
//   queued, transliterating, uploading, running, downloading
// riso_voice_runs active states (series takes pipeline):
//   queued, uploading, running, downloading

const VOICE_ACTIVE = Object.freeze(['queued', 'transliterating', 'uploading', 'running', 'downloading']);
const RISO_ACTIVE = Object.freeze(['queued', 'uploading', 'running', 'downloading']);

/**
 * Total active Kaggle voice runs across both voice tables.
 * Returns a non-negative integer.
 */
export function activeVoiceRunCount(db) {
  const ph = (arr) => arr.map(() => '?').join(', ');
  const v = db.get(
    `SELECT COUNT(*) AS n FROM voice_runs WHERE engine <> 'zonos' AND status IN (${ph(VOICE_ACTIVE)})`, // ZONOS runs on this laptop
    ...VOICE_ACTIVE,
  )?.n ?? 0;
  const r = db.get(
    `SELECT COUNT(*) AS n FROM riso_voice_runs WHERE status IN (${ph(RISO_ACTIVE)})`,
    ...RISO_ACTIVE,
  )?.n ?? 0;
  return v + r;
}

/** True when a new riso voice run may start (count < maxKaggleVoiceRuns). */
export function slotsAvailable(db, settings) {
  const max = settings?.risoReels?.maxKaggleVoiceRuns ?? 2;
  return activeVoiceRunCount(db) < max;
}
