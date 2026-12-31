// Word pop: the caption stands as captions always did (white, black edge, same size and place) and only its important words move: each
// springs once, in the active colour, when he says it, and keeps the colour. Which words are important: important.js.
import { widthOf } from './layout.js';
import { plainWord } from './colours.js';

const cs = (s) => Math.round(s * 100) / 100;
const MOST = 1.16;
const LEAST = 1.08;
/** ms from the word's start -> its size: out, a little back, rest. */
export const springOf = (peak) => Object.freeze([[0, 1], [80, peak], [150, 0.97], [220, 1]]);

export const pop = Object.freeze({
  scale: 1,
  spacing: 1, // as the plain captions (CAPTION_SPACING)
  space: 1,
  step: (size) => size, // the line height of the plain captions
  box: null, // placed exactly as the plain captions are

  parts({ lines, size, cue, times, colours, keyed, popped, motion }) {
    const [from, to] = [cs(cue.start), cs(cue.end)];
    const gap = widthOf(' ', size, this.spacing);
    return lines.flatMap((line) => line.words.flatMap((word) => {
      const common = { kind: 'word', layer: 2, x: word.x, base: word.base, w: word.w, size, text: word.text, n: word.n, outline: 7, shadow: 3, spacing: this.spacing };
      const said = cs(Math.max(from, Math.min(times[word.n].start, to)));
      if (!popped.has(word.n) || said >= to) return [{ ...common, from, to, fill: plainWord(word, colours, keyed) }];
      // the spring is as large as the room beside the word lets it be
      const peak = Math.round(Math.max(LEAST, Math.min(MOST, 1 + (1.8 * gap) / word.w)) * 100) / 100;
      const after = { ...common, layer: 3, from: said, to, fill: colours.active, important: true, ...(motion ? { spring: springOf(peak) } : {}) };
      return said > from ? [{ ...common, from, to: said, fill: colours.text }, after] : [after];
    }));
  },
});
