// The words the captions of a video show, point by point (pure): his own where he changed a caption, else what he was heard saying, else the script's.
// The captions and the pop-ups of a point read the same words here.
import { pointCues, sentenceCues, spokenSentenceCues, timedAs, timeWords } from './captions.js';
import { besideHidden, markShifts, moveShifted, quietIn, withChanged } from '../edit/captions.js';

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

/** The words of a point in the runs that no caption may cross: none runs from before a hidden sentence to after it, nor into a moved one. */
const runsOf = (words, his) => besideHidden(words, his?.changed, his?.shifted);

/**
 * The captions the video burns, in its seconds, before his hand-made ones: [{ start, end, text, wordTimes?, marginV? }]. timings: its points [{ start, end, speech, narration }];
 * shown: captionWords(); onScreen: what he changed (audio.timing.onScreen); lookOf(i): { limits: captionLimits(), marginV? } of the picture under point i; layouts: as in pointEnds.
 */
export function videoCaptions({ timings, shown, onScreen, lookOf, layouts }) {
  const ends = pointEnds(timings, shown, onScreen, layouts);
  return moveShifted(timings.flatMap((sc, i) => { // his "Earlier" and "Later", over the whole video: a neighbour in another point gives way too
    const { limits, ...place } = lookOf(i);
    const made = shown[i] ? pointCues(runsOf(shown[i], onScreen?.[i]), limits, ends[i])
      : pointCues([timeWords(sc.narration, sc.start, sc.speech)], limits, sc.start + sc.speech).map(({ wordTimes: _estimated, ...cue }) => cue);
    return markShifts(quietIn(made, onScreen?.[i]?.changed), onScreen?.[i]?.shifted).map((cue) => ({ ...cue, ...place }));
  }));
}

/** The same words sentence by sentence, on the same clock: for the subtitle files. */
export const sentenceCaptions = ({ timings, shown, onScreen }) => moveShifted(timings.flatMap((sc, i) => (shown[i]
  ? markShifts(spokenSentenceCues(runsOf(shown[i], onScreen?.[i])), onScreen?.[i]?.shifted)
  : sentenceCues([sc]))));
