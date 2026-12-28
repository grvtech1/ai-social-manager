// How one of his files fills its place over his words: the whole picture, the half above him, or a paper print above his head.
// The video (src/media/over-piece.js) and the player of the Edit screen (over.stage.js) both measure here, so what he sees
// is what is made. Pure; px of the 1080x1920 video.

export const GROW = 0.035; // how much a picture grows while it stands: the app's slow zoom (render.js motionFilter)
export const PAPER = '#F7F2E6';
export const EDGE = 22; // px of paper round the print
export const TURN = -2; // degrees: as a print lies on a desk
export const WASH = Object.freeze({ w: 6, dark: 0.25 }); // behind a file shown whole: its own colours from a copy 6 px wide, so no shape of it is seen twice, a quarter darker
export const PRINT_FOCUS = 0.3; // what stays of a taller file in a print: its upper part, where a face or the head of a page is
// The most of a file that filling the box may cut away: a phone's own 20:9 picture fills the video, a square one is shown whole.
const MOST_CUT = 0.22;
// Taller than this (a captured page): its top is shown at full width, whole it would be a thin strip.
const PAGE_TALL = 2.4;
// A picture that is as wide as the video and too tall for the half above him goes from its top to its end once, while he talks.
const REST = 0.8; // s it stands still at its top, and at its end
const READ = 240; // px of the video a second on its way, at most: a line of words is then 3 s between the platform's icons and the caption
const TALLEST_PRINT = 0.8; // width : height; a taller file is cut to it, or the print would be a stamp
const even = (n) => 2 * Math.round(n / 2);
const rad = (Math.abs(TURN) * Math.PI) / 180;
export const [COS, SIN] = [Math.cos(rad), Math.sin(rad)];

/**
 * How a file of iw x ih fills w x h: { fit: true } whole over a soft fill of itself, or { fit: false, focus } cut to fill it,
 * round `focus` of its height. `whole`: never cut (an AI picture carries its maker's mark in a corner).
 */
export function fillOf({ iw, ih }, { w, h }, whole = false) {
  const [file, box] = [iw / ih, w / h];
  if (!whole && 1 / file > PAGE_TALL && file < box) return { fit: false, focus: 0 };
  const cut = 1 - Math.min(file / box, box / file);
  return whole || cut > MOST_CUT ? { fit: true } : { fit: false, focus: 0.5 };
}

/** Whether a file as wide as w is so much taller than h that filling it would cut away more than is allowed. */
export const tooTall = ({ iw, ih }, { w, h }) => h / ((w * ih) / iw) < 1 - MOST_CUT;

/**
 * fillOf for the half above him. A picture that is too tall for it would be a strip there, with words nobody can read: it is as wide
 * as the video, and `focus` is where it has come at second `at` of the `seconds` it stands. `glide`: its { way (px), rest, moves (s) },
 * or none when it stands too short to be read on the way: then its top stays. A clip, and what was made with AI (`whole`), is as before.
 */
export function fillAbove(size, box, { seconds, at = 0, whole = false, moving = false }) {
  if (whole || moving || !tooTall(size, box)) return fillOf(size, box, whole);
  const [way, moves] = [(box.w * size.ih) / size.iw - box.h, seconds - 2 * REST];
  if (way > moves * READ) return { fit: false, focus: 0 };
  const u = Math.min(1, Math.max(0, (at - REST) / moves));
  return { fit: false, focus: u * u * (3 - 2 * u), glide: { way, rest: REST, moves } };
}

/** The print in `zone` (the free space above his head): { hole, x, y } the picture's window and the centre of the print. As large as it fits turned. */
export function printOf(zone, { iw, ih }, whole = false) {
  const shape = whole ? iw / ih : Math.max(TALLEST_PRINT, iw / ih);
  const edge = 2 * EDGE * (COS + SIN);
  const w = Math.min((zone.w - edge) / (COS + SIN / shape), (zone.h - edge) / (SIN + COS / shape));
  return { hole: { w: even(w), h: even(w / shape) }, x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
}
