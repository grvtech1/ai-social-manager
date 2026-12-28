// How far the hearing of a video's takes is, for the page he waits on (the Edit screen, by GET /api/content/:id/takes). The job
// writes each step into its own log as { progress: { step: 'hear' | 'edit', where: 'here' | 'kaggle', file, files, sound, ahead,
// speed } }; the time left is worked out when it is read. Only this laptop's offline model has a measured speed: no other way
// gets a number of minutes.
import { nowIso, parseJson } from '../core/util.js';

const SPEED_KEY = 'asr_local_speed'; // kept in the settings table, outside his settings
export const FIRST_SPEED = 1.7; // minutes of work for a minute of sound, until this laptop has measured its own
const LEAST_SOUND = 20; // s: a shorter take mostly measures the model being loaded
const SPEEDS = Object.freeze({ min: 0.1, max: 5 }); // slower than the hearing's own time limit: the laptop slept in between

export const hearSpeed = (db) => parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', SPEED_KEY)?.value_json, null)?.speed ?? FIRST_SPEED;

/** How long a take of `sound` seconds took (ms), kept for the next time. */
export function keepHearSpeed(db, { sound, ms }) {
  const speed = ms / 1000 / sound;
  if (sound < LEAST_SOUND || !(speed >= SPEEDS.min && speed <= SPEEDS.max)) return;
  db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', SPEED_KEY, JSON.stringify({ speed }), nowIso());
}

/** The step of the take at `i` of these: the seconds of its sound, and of the takes after it. */
export function hearStep(takes, i, speed) {
  const sound = takes.map((t) => t.meta.takeLook?.seconds ?? 0);
  return { progress: { step: 'hear', where: 'here', file: i + 1, files: takes.length, sound: sound[i], ahead: sound.slice(i + 1).reduce((sum, s) => sum + s, 0), speed } };
}

/** { step, where, file, files, minutes (left, about; null when not known), late (this file takes longer than it should) } of a running job, or null. */
export function hearProgress(db, jobId, now = Date.now()) {
  const row = db.get("SELECT at, data_json FROM job_events WHERE job_id = ? AND data_json LIKE '{\"progress\":%' ORDER BY id DESC LIMIT 1", jobId);
  const p = parseJson(row?.data_json, null)?.progress;
  if (!p) return null;
  const here = p.speed ? p.sound * p.speed * 1000 - (now - Date.parse(row.at)) : null; // ms this file still needs
  return {
    step: p.step, where: p.where ?? null, file: p.file ?? null, files: p.files ?? null,
    minutes: here > 0 ? Math.ceil((here + p.ahead * p.speed * 1000) / 60_000) : null, late: here !== null && here <= 0,
  };
}
