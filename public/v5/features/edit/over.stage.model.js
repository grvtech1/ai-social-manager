// What the player shows for a file over his words: which one stands at a second of the video, the second of the clip that plays
// then, and where the pictures go. Pure; px of the 1080x1920 video. The measures are those of the video (over.shape.js).
import { insertSpans } from './clock.model.js';
import { isOver, ownPicture } from './over.model.js';
import { GROW } from './over.shape.js';

export const [W, H] = [1080, 1920];
const HOLD = 0.05; // s before a clip's end: its last picture can still be shown
const KEEP = 3; // files held ready: the one that stands and the next ones
const within = (x, a, b) => Math.min(b, Math.max(a, x));

/** One name for a file at its words: another file there, or the same one elsewhere, is another one. */
export const keyOf = (ins) => `${ins.fromWord} ${ins.file.assetId}`;

/**
 * The files over his words that can be shown: [{ key, item, start, place, from, to, skip, of }], from and to in seconds of the video. One that stands at several
 * places is there once for each: `skip` is how long it has stood before, `of` how long it stands in all.
 * `known`: item by asset id; `local`: { [first word]: { start?, place? } }, what he is changing right now.
 */
export function shownOver(doc, clock, known, local = {}) {
  return doc.inserts.filter(isOver).flatMap((ins) => {
    const { assetId, start, place } = ins.file;
    const item = known.get(assetId);
    if (!ownPicture(item?.url)) return [];
    const spans = insertSpans(doc, clock, ins);
    const long = (list) => list.reduce((sum, s) => sum + s.to - s.from, 0);
    return spans.map(({ from, to }, n) => ({ key: keyOf(ins), item, start, place, ...local[ins.fromWord], from, to, skip: long(spans.slice(0, n)), of: long(spans) }));
  });
}

export const standingAt = (list, t) => list.find((x) => t >= x.from && t < x.to) ?? null;
/** The ones to hold ready at second t: what stands there and what comes next, else the first ones (he may play from the start). */
export const nearest = (list, t) => [...list.filter((x) => x.to > t), ...list.filter((x) => x.to <= t)].slice(0, KEEP);
/** The second of a clip of `length` seconds that stands at second t of the video: it goes on, and its last picture stays. */
export const clipTime = ({ start, from, skip = 0 }, t, length) => within(start + skip + t - from, 0, Math.max(0, length - HOLD));
/** How far a picture has grown at second t: 0 to 1. */
export const grownAt = ({ from, to }, t) => within((t - from) / (to - from), 0, 1);

/**
 * Where a picture of iw x ih is read (sx, sy, sw, sh: its own px) and drawn (x, y, w, h), filling `box` as over.shape.js
 * fillOf says. `grown`: how far a picture has grown (0 to 1); null for a clip, which plays as it is.
 */
export function pictureIn({ iw, ih }, box, { fit, focus }, grown = null) {
  const g = grown === null ? 1 : 1 + GROW * grown;
  if (fit) {
    const scale = Math.min(box.w / iw, box.h / ih) * (grown === null ? 1 : g / (1 + GROW)); // it has its full size when it has grown
    const [w, h] = [iw * scale, ih * scale];
    return { sx: 0, sy: 0, sw: iw, sh: ih, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
  }
  const scale = Math.max(box.w / iw, box.h / ih);
  const [w, h] = [box.w / scale, box.h / scale];
  return { sx: (iw - w) / 2 + (w - w / g) / 2, sy: (ih - h) * focus + (h - h / g) / 2, sw: w / g, sh: h / g, ...box };
}

/** The stretch of his own picture (vw x vh) that stands under a clip, with his face where the video puts it. */
export function himBelow({ vw, vh }, { half, faceY }) {
  const scale = Math.max(W / vw, half.presH / vh);
  const [sw, sh] = [W / scale, half.presH / scale];
  return { sx: (vw - sw) / 2, sy: within(vh * faceY - (half.presH * half.faceAt) / scale, 0, vh - sh), sw, sh };
}
