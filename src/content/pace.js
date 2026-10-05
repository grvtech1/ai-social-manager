// Approximate script duration for rehearsal. Prefer recognised words from recent recordings,
// otherwise estimate from script words and video length or the configured drafting pace.
// Synthetic voices do not contribute; no estimate guarantees the actual delivery length.
import { parseJson } from '../core/util.js';

const RECENT_VIDEOS = 5;
const OWN_VOICE = ['camera', 'upload'];

const wordCount = (pkg) => pkg.scenes.map((s) => s.narration).join(' ').split(/\s+/).filter(Boolean).length;

/** Approximate drafting pace. Prefer recognised spoken words, otherwise use script/duration. */
export function measuredPace(db) {
  const rows = db.all(
    `SELECT r.duration_s, r.timings_json, v.package_json FROM renders r JOIN content_versions v ON v.id = r.version_id
     WHERE r.status = 'succeeded' AND r.tts_provider IN (${OWN_VOICE.map(() => '?').join(',')}) AND r.duration_s > 5
     ORDER BY r.created_at DESC LIMIT 50`,
    ...OWN_VOICE
  );
  // One value per script: re-renders (and test copies) of the same recording count once.
  const byScript = new Map();
  for (const r of rows) {
    const pkg = parseJson(r.package_json, null);
    if (!pkg?.scenes?.length) continue;
    const key = pkg.scenes.map((s) => s.narration).join(' ');
    const timing = parseJson(r.timings_json, {});
    const recognised = timing.captionSource === 'spoken' && typeof timing.transcript === 'string' && timing.transcript.trim();
    const count = recognised ? timing.transcript.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length : wordCount(pkg);
    const speed = count / r.duration_s;
    // Use the app's configured drafting range (Settings: 1.5-4 words/s). A truncated
    // take or unrelated recording must not turn an entire script into a six-second estimate.
    if (speed < 1.5 || speed > 4) continue;
    if (!byScript.has(key)) byScript.set(key, { speed, basis: recognised ? 'spoken-word estimate' : 'script/duration estimate' });
    if (byScript.size >= RECENT_VIDEOS) break;
  }
  if (!byScript.size) return null;
  const paces = [...byScript.values()].map(v => v.speed).sort((a, b) => a - b);
  const mid = paces.length / 2;
  const median = paces.length % 2 ? paces[Math.floor(mid)] : (paces[mid - 1] + paces[mid]) / 2;
  return { wordsPerSecond: Math.round(median * 100) / 100, videos: paces.length, basis: [...byScript.values()].every(v => v.basis === 'spoken-word estimate') ? 'spoken-word estimate' : 'script/duration estimate' };
}

/**
 * { words, seconds, wordsPerSecond, source, min, max, fits, advice }: the script's length at
 * `pace` (from measuredPace) or the Setup pace, against the channel's target length.
 */
export function scriptEstimate(pkg, settings, pace = null) {
  const words = wordCount(pkg);
  const usable = Number.isFinite(pace?.wordsPerSecond) && pace.wordsPerSecond > 0;
  const wps = usable ? pace.wordsPerSecond : settings.production.wordsPerSecond;
  const seconds = Math.round(words / wps);
  const { durationMinSeconds: min, durationMaxSeconds: max } = settings.production;
  const fits = seconds >= min && seconds <= max;
  const advice = seconds > max ? `About ${seconds} s: cut about ${Math.ceil(words - max * wps)} words to stay under ${max} s.` : seconds < min ? `About ${seconds} s: shorter than ${min} s; add a point or an example.` : null;
  return { words, seconds, wordsPerSecond: wps, source: usable ? 'your recordings' : 'setting', basis: usable ? pace.basis ?? 'recording-based estimate' : 'configured estimate', min, max, fits, advice };
}
