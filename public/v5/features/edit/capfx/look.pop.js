// Word pop: white letters with a black edge, the size of the other two moving looks, and only the important words move: each springs once, in
// the active colour, when he says it, and keeps the colour. The words stand further apart than in the plain captions, so that one that grows
// has room and no other word has to move. Which words are important: important.js.
import { capOf, dropOf, widest, widthOf } from './layout.js';
import { plainWord } from './colours.js';

const cs = (s) => Math.round(s * 100) / 100;
const MOST = 1.16;
const OUTLINE = 7;
const SHADOW = 3;
/** ms from the word's start -> its size: out, a little back, rest. */
export const springOf = (peak) => Object.freeze([[0, 1], [80, peak], [150, 0.97], [220, 1]]);

/** How far a side of a popped word may move out: up to where its black edge would reach the letters beside it. */
const roomOf = (size, look) => widthOf(' ', size, look.spacing) * look.space - OUTLINE;

export const pop = Object.freeze({
  scale: 98 / 76, // as Paper strip and Slide box
  spacing: 1, // as the plain captions (CAPTION_SPACING)
  space: 1.5,
  step: (size) => 1.34 * 0.86 * size, // the line distance of Slide box
  /** What stands round the words: the edge, the shadow and the room a popped word grows into. */
  box(size) {
    const edge = OUTLINE + SHADOW;
    return { top: capOf(size) * MOST + edge, bottom: dropOf(size) * MOST + edge, side: roomOf(size, this) + edge };
  },
  width(lines, size) { return widest(lines, size, this) + 2 * this.box(size).side; },
  height(lines, size) { const box = this.box(size); return box.top + (lines.length - 1) * this.step(size) + box.bottom; },

  parts({ lines, size, cue, times, colours, keyed, popped, motion }) {
    const [from, to] = [cs(cue.start), cs(cue.end)];
    const room = roomOf(size, this);
    return lines.flatMap((line) => line.words.flatMap((word) => {
      const common = { kind: 'word', layer: 2, x: word.x, base: word.base, w: word.w, size, text: word.text, n: word.n, outline: OUTLINE, shadow: SHADOW, spacing: this.spacing };
      const said = cs(Math.max(from, Math.min(times[word.n].start, to)));
      if (!popped.has(word.n) || said >= to) return [{ ...common, from, to, fill: plainWord(word, colours, keyed) }];
      // the spring is as large as the room beside the word lets it be: a long word grows less
      const peak = Math.floor(Math.min(MOST, 1 + (2 * room) / word.w) * 100) / 100;
      const after = { ...common, layer: 3, from: said, to, fill: colours.active, important: true, ...(motion ? { spring: springOf(peak) } : {}) };
      return said > from ? [{ ...common, from, to: said, fill: colours.text }, after] : [after];
    }));
  },
});
