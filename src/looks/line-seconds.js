// The length of one script line. lineTiming is the ONE decision the board, the 3D length check and the shot jobs use (P01 A2):
// the measured voice when it is this script's, else the script's pace. secondsOf is the script pace alone.
import { SHOT_SECONDS } from '../reels/spec-from-line.js';

const FPS = 30; // the output frame rate of a shot (src/reels/spec-from-line.js rounds a shot to whole frames at this rate)
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * { basis, seconds } of line `index`: 'measured' (the voice of this script, voiceOf's `measured` scenes), 'script_pace' (about,
 * from the words), or 'none' (seconds null). `voice` = make-voice.js voiceOf's answer, or null.
 */
export function lineTiming(view, voice, index) {
  const m = voice?.measured ? voice.scenes?.[index] : null;
  if (m && Number.isFinite(m.start) && Number.isFinite(m.end) && m.end > m.start) return Object.freeze({ basis: 'measured', seconds: round2(m.end - m.start) });
  const pace = secondsOf(view, index);
  return Object.freeze(pace === null ? { basis: 'none', seconds: null } : { basis: 'script_pace', seconds: pace });
}

/** How long a shot of a line this long is: whole frames, never under the minimum shot (as specFromLine makes it); null when unknown. */
export const shotSeconds = (seconds) => (Number.isFinite(seconds) ? Math.max(SHOT_SECONDS.min, Math.round(seconds * FPS) / FPS) : null);

/** The length of a line in seconds (about: from the script's pace), or null. */
export function secondsOf(view, index) {
  const start = view.lines[index].at;
  const end = view.lines[index + 1]?.at ?? view.seconds;
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) * 100) / 100 : null;
}

/** True when a 3D shot refuses a line of this many seconds. */
export const tooLongFor3d = (seconds) => Number.isFinite(seconds) && seconds > SHOT_SECONDS.max;
