// How long a script will run, at the pace you really speak. Measured from your own finished
// videos (the script's words ÷ the video's length, pauses already tightened), else the pace set
// in Setup. Synthetic and AI voices never count: they are not how you talk.
import { parseJson } from '../core/util.js';

const RECENT_VIDEOS = 5;
const OWN_VOICE = ['camera', 'upload'];

const wordCount = (pkg) => pkg.scenes.map((s) => s.narration).join(' ').split(/\s+/).filter(Boolean).length;

/** Your speaking pace from your latest own-voice videos: { wordsPerSecond, videos }, or null. */
export function measuredPace(db) {
  const rows = db.all(
    `SELECT r.duration_s, v.package_json FROM renders r JOIN content_versions v ON v.id = r.version_id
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
    if (!byScript.has(key)) byScript.set(key, wordCount(pkg) / r.duration_s);
    if (byScript.size >= RECENT_VIDEOS) break;
  }
  if (!byScript.size) return null;
  const paces = [...byScript.values()].sort((a, b) => a - b);
  const mid = paces.length / 2;
  const median = paces.length % 2 ? paces[Math.floor(mid)] : (paces[mid - 1] + paces[mid]) / 2;
  return { wordsPerSecond: Math.round(median * 100) / 100, videos: paces.length };
}

/**
 * { words, seconds, wordsPerSecond, source, min, max, fits, advice }: the script's length at
 * `pace` (from measuredPace) or the Setup pace, against the channel's target length.
 */
export function scriptEstimate(pkg, settings, pace = null) {
  const words = wordCount(pkg);
  const wps = pace?.wordsPerSecond ?? settings.production.wordsPerSecond;
  const seconds = Math.round(words / wps);
  const { durationMinSeconds: min, durationMaxSeconds: max } = settings.production;
  const fits = seconds >= min && seconds <= max;
  const advice = seconds > max ? `About ${seconds} s: cut about ${Math.ceil(words - max * wps)} words to stay under ${max} s.` : seconds < min ? `About ${seconds} s: shorter than ${min} s; add a point or an example.` : null;
  return { words, seconds, wordsPerSecond: wps, source: pace ? 'your recordings' : 'setting', min, max, fits, advice };
}
