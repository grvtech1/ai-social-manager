// What the player shows for a file over his words: which one stands at a second of the video, the second of the clip that plays
// then, and where the pictures go. Pure; px of the 1080x1920 video. The measures are those of the video (over.shape.js).
import { insertSpans } from './clock.model.js';
import { isOver, ownPicture } from './over.model.js';
import { GROW, holdOf, seamFor, sizeAt, slideAt, standsAs } from './over.shape.js';

export const [W, H] = [1080, 1920];
const HOLD = 0.05; // s before a clip's end: its last picture can still be shown
const KEEP = 3; // files held ready: the one that stands and the next ones
const within = (x, a, b) => Math.min(b, Math.max(a, x));

/** One name for a file at its words: another file there, or the same one elsewhere, is another one. */
export const keyOf = (ins) => `${ins.fromWord} ${ins.file.assetId}`;

/**
 * The files over his words that can be shown: [{ key, item, start, place, from, to, skip, of }], from and to in seconds of the video. One that stands at several
 * places is there once for each: `skip` is how long it has stood before, `of` how long it stands in all.
 * `known`: item by asset id; `local`: { [first word]: { start?, place? } }, what he is changing right now. `measured`: whether his head is (over.shape.js standsAs).
 */
export function shownOver(doc, clock, known, local = {}, measured = true) {
  return doc.inserts.filter(isOver).flatMap((ins) => {
    const { assetId, start, place } = ins.file;
    const item = known.get(assetId);
    if (!ownPicture(item?.url)) return [];
    const spans = insertSpans(doc, clock, ins);
    const long = (list) => list.reduce((sum, s) => sum + s.to - s.from, 0);
    return spans.map(({ from, to }, n) => ({ key: keyOf(ins), item, start, ...local[ins.fromWord], place: standsAs(local[ins.fromWord]?.place ?? place, measured), from, to, skip: long(spans.slice(0, n)), of: long(spans) }));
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

/** His own picture (vw x vh) under a file: the 9:16 middle of it that the video shows, and where that lies in the frame. at: seamFor; `e`: slideAt; `shift`: how far he is moved down anyway. */
export function himBelow({ vw, vh }, { shift = 0 }, { scale, y }, e = 1) {
  const [sw, sh] = [Math.min(vw, (vh * W) / H), Math.min(vh, (vw * H) / W)];
  const { side, w, h } = sizeAt(scale);
  return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh, x: side, y: y * e + shift * scale, w, h };
}

const TOUCHES = 0.02; // s
const framesOf = (one) => Math.max(1, Math.round((one.to - one.from) * 30));
/** Whether a file above him comes in and goes: as over-draw.js slideOf says it of the video, which ends at `end`. */
const comesAndGoes = (one, list, end) => ({
  arrives: one.from > TOUCHES && one.skip < TOUCHES && !list.some((x) => Math.abs(x.to - one.from) < TOUCHES),
  leaves: one.to < end - TOUCHES && one.skip + one.to - one.from > one.of - TOUCHES && !list.some((x) => Math.abs(x.from - one.to) < TOUCHES),
});
/** How far a file above him has come in at second t. */
export function slideIn(one, list, t, end = Infinity) {
  if (one.place !== 'above') return 1;
  const frames = framesOf(one);
  const k = within(Math.floor((t - one.from) * 30 + 0.01), 0, frames - 1);
  return slideAt(k, frames, comesAndGoes(one, list, end));
}

/** The size of a file, or that of a wide picture while the page has not read it. */
export const sizeOf = (item) => ({ iw: item?.iw ?? 16, ih: item?.ih ?? 9 });
/** The files that stand above him, by the key of their insert, with the row their captions end at (`bottom`) and how long none stands there (`hold`, holdOf). */
export const captionEnds = (plan) => (plan?.list ?? []).filter((x) => x.place === 'above').reduce((all, x) => {
  const [first, last] = holdOf(framesOf(x), comesAndGoes(x, plan.list, plan.end ?? Infinity));
  return new Map([...all, [x.key, { bottom: seamFor(plan.lay.half, sizeOf(x.item)).captionBottom, hold: [all.get(x.key)?.hold[0] ?? first, last] }]]);
}, new Map());
