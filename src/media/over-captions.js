// Pure: the captions while his clip or picture stands above him (over-piece.js `above`). He is in the lower part then, so they
// sit on the seam in one line, as in the app's own half picture. A caption that runs over the edge of such a stretch is
// divided there, at the word that is said; every word keeps its time, and none is lost. The dividing itself is seamCues, which
// the player of the Edit screen asks too.
import { chunkNarration, cueFitter, lineFitter } from './captions.js';
import { splitFrame } from './slides.js';

export { seamCues } from '../../public/v5/features/edit/cap.rule.js';

/** How the captions of these settings sit on the seam of the half picture with the clip on top: what seamCues takes. */
export function seamOf(settings) {
  const half = splitFrame(settings, 'clipTop');
  const c = { ...settings.production.captions, maxLines: half.captionMaxLines };
  const one = { ...settings, production: { ...settings.production, captions: c } };
  return {
    marginV: 1920 - half.captionBottom,
    chunksOf: (text) => chunkNarration(text, { maxWords: c.maxWordsPerChunk, maxCharsPerLine: c.maxCharsPerLine, maxLines: c.maxLines, fitsLine: lineFitter(one, half) }),
    fits: cueFitter(one, half, c.maxLines),
  };
}
