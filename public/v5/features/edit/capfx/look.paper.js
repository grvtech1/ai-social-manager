// Paper strip: each line of the caption stands on its own torn strip of paper, a little tilted, that is laid down with a short rise; a marker
// runs along under the words as he says them. The new videos' look. Measures are shares of the letters' size, taken from the trial at 98.
import { capOf, widest, xOf, widthOf } from './layout.js';
import { markerStroke, tornStrip } from './shapes.js';
import { brightness, onPaper } from './colours.js';

const PADX = 40 / 98;
const PADY = 26 / 98;
const SHADOW = Object.freeze({ x: 5 / 98, y: 11 / 98, blur: 9 / 98, fill: '#1A1204', alpha: 0.47 });
const EDGE = '#D8CBA9';
export const PAPER = '#FBF6E9';
const TURNS = Object.freeze([-1.3, 0.9, -0.7, 1.2]); // degrees, counted as the video's file counts them (up to the left)
const STEEPEST = Math.sin((1.3 * Math.PI) / 180);
export const LEAD = 0.07; // the strip is down this long before its first word; the one before has gone by then
const SECOND = 0.05; // the second strip lands this much after the first
const RISE = Object.freeze({ dy: 28, ms: 120 });
const MARK_RUN = Object.freeze({ most: 220, least: 60 }); // ms the marker takes over one word

const cs = (s) => Math.round(s * 100) / 100;
const until = (s) => Math.floor(s * 100 + 1e-6) / 100; // an end is never later than asked: the strip has gone
const sagOf = (wide, size) => (STEEPEST * (wide + 2 * PADX * size)) / 2;

export const paper = Object.freeze({
  scale: 98 / 76,
  spacing: 0,
  space: 1,
  step: (size) => 1.62 * 0.86 * size,
  /** What stands round the words: above the first base line, below the last and beside the widest line. The rise and the shadow are counted. */
  box(size, wide) {
    const sag = sagOf(wide, size);
    return { top: capOf(size) + PADY * size + sag, bottom: PADY * size + (SHADOW.y + SHADOW.blur) * size + RISE.dy + sag, side: PADX * size + (SHADOW.x + SHADOW.blur) * size };
  },
  width(lines, size) { const wide = widest(lines, size, this); return wide + 2 * this.box(size, wide).side; },
  height(lines, size) { const box = this.box(size, widest(lines, size, this)); return box.top + (lines.length - 1) * this.step(size) + box.bottom; },

  parts({ lines, size, cue, next, times, colours, seed, motion }) {
    const [cap, x, padx, pady] = [capOf(size), xOf(size), PADX * size, PADY * size];
    const turn = TURNS[seed % TURNS.length];
    // the strip goes before the next one lands; a caption with no neighbour near stays its own time
    const last = next - LEAD > cue.start ? Math.min(cue.end, next - LEAD) : cue.end;
    return lines.flatMap((line, k) => {
      const own = seed + k * 13;
      const from = cs(Math.max(0, cue.start - LEAD + k * SECOND));
      const to = Math.max(from + 0.01, until(last));
      const [top, height] = [line.base - cap - pady, cap + 2 * pady];
      const [left, wide] = [line.x0 - padx, line.x1 - line.x0 + 2 * padx];
      const common = { from, to, turn: turn * (k ? -0.8 : 1), org: [Math.round((line.x0 + line.x1) / 2), Math.round(top + height / 2)], ...(motion ? { rise: RISE } : {}) };
      const strip = tornStrip(wide, height, own);
      const sheet = [
        { kind: 'path', layer: 1, ...common, x: left + SHADOW.x * size, y: top + SHADOW.y * size, d: strip, fill: SHADOW.fill, alpha: SHADOW.alpha, blur: Math.round(SHADOW.blur * size) },
        { kind: 'path', layer: 1, ...common, x: left, y: top + (3 * size) / 98, d: strip, fill: EDGE, alpha: 1 },
        { kind: 'path', layer: 1, ...common, x: left, y: top, d: strip, fill: PAPER, alpha: 1, paper: true },
      ];
      const marks = line.words.flatMap((word, j) => {
        const said = times[word.n];
        const start = cs(Math.max(from, said.start));
        if (start >= to) return [];
        const mw = word.w + (j === line.words.length - 1 ? (20 * size) / 98 : widthOf(' ', size) + (12 * size) / 98);
        const mh = x * 1.42;
        const mx = word.x - (10 * size) / 98;
        const run = Math.round(Math.max(MARK_RUN.least, Math.min(MARK_RUN.most, (said.end - said.start) * 1000) * 0.8));
        const wipe = { x0: Math.round(mx - 6), x1: Math.round(mx + mw + 10), y0: Math.round(top - 30), y1: Math.round(top + height + 40), ms: run };
        return [{ kind: 'path', layer: 2, ...common, from: start, x: mx, y: word.base - x * 1.16, d: markerStroke(mw, mh, own + word.n), fill: colours.active, alpha: brightness(colours.active) > 0.3 ? 0.97 : 0.35, mark: word.n, ...(motion ? { wipe } : {}) }];
      });
      const words = line.words.map((word) => ({ kind: 'word', layer: 3, ...common, x: word.x, base: word.base, w: word.w, size, text: word.text, n: word.n, fill: onPaper(colours.text), outline: 0, shadow: 0 }));
      return [...sheet, ...marks, ...words];
    });
  },
});
