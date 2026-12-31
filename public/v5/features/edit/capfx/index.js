// The moving caption looks: one file each (look.*.js), found here by their highlight style. A caption's lines, its place and its word times go
// in; drawn parts come out, which the render writes into the video's caption file (write-ass.js) and the player draws (write-svg.js). Nothing
// else knows a look by name. Pure.
import { paper } from './look.paper.js';
import { pop } from './look.pop.js';
import { slide } from './look.slide.js';
import { dropOf, placeLines, widest } from './layout.js';
import { keyOf, popIndexes } from './important.js';
import { seedOf } from './shapes.js';

export const LOOKS = Object.freeze({ paper, slide, pop });
export const CAPTION_LOOKS_VERSION = 1; // a look drawn differently makes its videos again (render.js fingerprint)
export const fxLook = (style) => (Object.hasOwn(LOOKS, style) ? LOOKS[style] : null);
/** The letters of this look for captions of `size`. */
export const lookSize = (look, size) => Math.round(size * look.scale);
/** What a look takes on the frame at a size, for captionPlacement (cap.rule.js); null: placed as the plain captions are. */
export const blockOf = (look, lines) => (look.box ? Object.freeze({
  height: (size) => look.height(lines, size),
  width: (size) => look.width(lines, size),
}) : null);

/** The words' times, held inside their caption and in the order they are said. */
const held = (times, cue) => times.reduce((out, t, i) => {
  const start = Math.min(cue.end, Math.max(t.start, i ? out[i - 1].start : cue.start));
  return [...out, { start, end: Math.max(start, t.end) }];
}, []);

/**
 * One caption -> its parts. lines: [[word]]; at: { x: the lines' middle, bottom: the lowest point of the whole look, size: of its letters };
 * cue: { start, end }; next: when the caption after it starts; times: one { start, end } a word; colours: { text, active, key };
 * keys: the key words (keyOf) or null; important: importantOf() for Word pop; motion false: the resting state.
 */
export function captionParts({ style, lines, at, cue, next = Infinity, times, colours, keys = null, important, motion = true }) {
  const look = LOOKS[style];
  const box = look.box ? look.box(at.size, widest(lines, at.size, look)) : null;
  const base = box ? at.bottom - box.bottom : at.bottom - dropOf(at.size);
  const placed = placeLines(lines, { size: at.size, look, step: look.step(at.size), middle: at.x, base });
  const words = placed.flatMap((line) => line.words);
  const texts = words.map((w) => w.text);
  return look.parts({
    lines: placed, size: at.size, cue, next, times: held(times, cue), colours, motion,
    keyed: new Set(words.filter((w) => keys?.has(keyOf(w.text))).map((w) => w.n)),
    popped: style === 'pop' ? popIndexes(texts, important) : new Set(),
    seed: seedOf(texts.join(' ')),
  });
}
