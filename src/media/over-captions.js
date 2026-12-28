// Pure: the captions while his clip or picture stands above him (over-piece.js `above`). He is in the lower part then, so they
// stand in one line between the file and his hair. A caption that runs over the edge of such a stretch is
// divided there, at the word that is said; every word keeps its time, and none is lost. The dividing itself is seamCues, which
// the player of the Edit screen asks too.
import { captionLimits } from './captions.js';
import { breakWords } from '../../public/v5/features/edit/cap.breaks.js';
import { splitFrame } from './slides.js';

export { seamCues } from '../../public/v5/features/edit/cap.rule.js';

const H = 1920;
const CHIN_UNDER_FACE = 240; // where his chin is taken to end, under the middle of his face, while nobody measured it

/** What over.shape.js seamFor has to know of a video: his head at its place in the full frame (place.rule.js hisPlace), the platform's line and the rows of a caption. */
export function halfOf(settings, { hairAt, neckAt, faceAt }) {
  const { top, bottom } = settings.production.safeArea;
  const { clipH, x } = splitFrame(settings, 'clipTop');
  return {
    hair: Math.max(0, hairAt), chin: Math.min(H, neckAt ?? Math.round(faceAt * H) + CHIN_UNDER_FACE),
    line: H - bottom, lowest: clipH, cap: 2 * Math.round((settings.production.captions.fontSize * 1.3) / 2) + 14, top, x,
  };
}

/** How the captions of these settings stand there, in one line: what seamCues takes beside the stretches [from, to, marginV]. */
export function seamOf(settings) {
  const half = splitFrame(settings, 'clipTop');
  const limits = captionLimits(settings, half, half.captionMaxLines);
  return { chunksOf: (words) => breakWords(words, limits), fits: (text) => limits.width(text) <= limits.room };
}
