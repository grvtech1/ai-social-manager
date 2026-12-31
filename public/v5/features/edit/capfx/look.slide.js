// Slide box: a rounded box in the active colour glides from word to word with his voice; the word it covers is dark. On a new line it grows
// where it is. The move is five frames, written one by one, so the video and the player step alike. Measures are shares of the size (trial at 98).
import { capOf, widest } from './layout.js';
import { roundRect } from './shapes.js';
import { inkOn, plainWord } from './colours.js';

const PAD = Object.freeze({ x: 16 / 98, top: 17 / 98, bottom: 19 / 98, radius: 16 / 98 });
const OVERSHOOT = 0.1; // how far past its word the box may swing, beside the widest line
const EDGE = 10; // the black edge and shadow of the letters under the last line
const STEPS = 5; // frames of one move
const FPS = 30;
const COVERS = 0.5; // of a word's width: from there on the word is dark

// The box steps with the video's frames: it starts to move on the first frame at which the word is said, never before.
const frameOf = (s) => Math.ceil(s * FPS - 1e-6);
const timeOf = (frame) => Math.floor((frame * 100) / FPS) / 100;
const outBack = (t) => 1 + 2.3 * (t - 1) ** 3 + 1.3 * (t - 1) ** 2;
const covers = (rect, word) => rect.line === word.line && Math.min(rect.x + rect.w, word.x + word.w) - Math.max(rect.x, word.x) > COVERS * word.w;

/** Where the box stands, frame by frame, while one word is said: from frame `first` up to frame `after`. */
function movesOf(box, prev, first, after, motion) {
  const steps = motion ? Math.min(STEPS, Math.max(1, after - first - 1)) : 1;
  const same = prev !== null && prev.line === box.line;
  return Array.from({ length: steps }, (_, s) => {
    const t = steps > 1 ? outBack((s + 1) / steps) : 1;
    const k = 0.7 + 0.3 * t; // grows in place where there is nothing on this line to come from
    const rect = same
      ? { ...box, x: prev.x + (box.x - prev.x) * t, w: prev.w + (box.w - prev.w) * t }
      : { ...box, x: box.x + (box.w * (1 - k)) / 2, y: box.y + (box.h * (1 - k)) / 2, w: box.w * k, h: box.h * k };
    return { from: timeOf(first + s), to: timeOf(s + 1 < steps ? first + s + 1 : after), rect };
  });
}

export const slide = Object.freeze({
  scale: 98 / 76,
  spacing: 0,
  space: 1.45,
  step: (size) => 1.34 * 0.86 * size,
  box: (size) => ({ top: capOf(size) + PAD.top * size, bottom: (size * 660) / 2929 + EDGE, side: (PAD.x + OVERSHOOT) * size }),
  width(lines, size) { return widest(lines, size, this) + 2 * this.box(size).side; },
  height(lines, size) { const box = this.box(size); return box.top + (lines.length - 1) * this.step(size) + box.bottom; },

  parts({ lines, size, cue, times, colours, keyed, motion }) {
    const cap = capOf(size);
    const words = lines.flatMap((line, k) => line.words.map((word) => ({ ...word, line: k })));
    const boxes = words.map((w) => ({ line: w.line, x: w.x - PAD.x * size, y: w.base - cap - PAD.top * size, w: w.w + 2 * PAD.x * size, h: cap + (PAD.top + PAD.bottom) * size }));
    const starts = words.map((w) => frameOf(w.n ? times[w.n].start : cue.start));
    const moves = words.flatMap((w, i) => {
      const after = i + 1 < words.length ? starts[i + 1] : frameOf(cue.end);
      return after > starts[i] ? movesOf(boxes[i], i ? boxes[i - 1] : null, starts[i], after, motion) : [];
    });
    const box = moves.map((m) => ({ kind: 'path', layer: 1, from: m.from, to: m.to, x: m.rect.x, y: m.rect.y, d: roundRect(m.rect.w, m.rect.h, PAD.radius * size), fill: colours.active, alpha: 1, box: true }));
    // each word is one part for as long as it looks the same: dark under the box, in its own colour with the black edge elsewhere
    const text = words.flatMap((word) => {
      const spans = moves.reduce((out, m) => {
        const [dark, last] = [covers(m.rect, word), out.at(-1)];
        return last && last.dark === dark && last.to === m.from ? [...out.slice(0, -1), { ...last, to: m.to }] : [...out, { dark, from: m.from, to: m.to }];
      }, []);
      const common = { kind: 'word', x: word.x, base: word.base, w: word.w, size, text: word.text, n: word.n };
      return spans.map(({ dark, from, to }) => (dark
        ? { ...common, layer: 3, from, to, fill: inkOn(colours.active), outline: 0, shadow: 0, dark: true }
        : { ...common, layer: 2, from, to, fill: plainWord(word, colours, keyed), outline: 7, shadow: 3 }));
    });
    return [...box, ...text];
  },
});
