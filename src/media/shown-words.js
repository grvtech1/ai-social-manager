// The words the captions of a video show, point by point (pure): his own where he changed a caption, else what he was heard saying, else the script's.
// The captions and the pop-ups of a point read the same words here.
import { timedAs } from './captions.js';
import { withChanged } from '../edit/captions.js';

/** Per point [{ text, start, end }] in seconds of the video, or null where nothing was measured. spoken: the heard words, when the captions show them and not the script's. */
export function captionWords({ timing, words }, scenes, spoken = null) {
  const { onScreen, scriptWords } = timing ?? {};
  if (spoken) return spoken.map((ws, i) => withChanged(ws, onScreen?.[i].changed));
  return scenes.map((scene, i) => onScreen?.[i].words ?? scriptWords?.[i] ?? (words?.[i]?.length ? timedAs(scene.narration, words[i]) : null));
}

/**
 * Until when the last caption of each point may stay: the next point's first word, or its sentence whose caption he hid, as on the player.
 * Its own end where nothing was measured or the picture changes its layout (`layouts`, per point).
 */
export function pointEnds(timings, shown, onScreen, layouts = []) {
  const begins = (i) => Math.min(shown[i]?.[0]?.start ?? Infinity, ...(onScreen?.[i]?.changed ?? []).filter((c) => !c.words.length).map((c) => c.start));
  return timings.map((sc, i) => (shown[i + 1] && layouts[i + 1] === layouts[i] ? begins(i + 1) : sc.end));
}
