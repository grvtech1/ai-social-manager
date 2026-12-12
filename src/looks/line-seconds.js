// The length of one script line, from the script's pace (not the measured voice): what a 3D shot of it is refused on.
import { SHOT_SECONDS } from '../reels/spec-from-line.js';

/** The length of a line in seconds (about: from the script's pace), or null. */
export function secondsOf(view, index) {
  const start = view.lines[index].at;
  const end = view.lines[index + 1]?.at ?? view.seconds;
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) * 100) / 100 : null;
}

/** True when a 3D shot refuses a line of this many seconds. */
export const tooLongFor3d = (seconds) => Number.isFinite(seconds) && seconds > SHOT_SECONDS.max;
