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
// The file above him, and he under it with his whole head.
const AIR = 24; // rows between the file and his hair, at least
const MARGIN = 16; // of a file that is shown whole, to the caption
const LEAST_UP = 600; // the file has so many rows (or all it needs) before he gets smaller for it
const [W, H] = [1080, 1920];
export const BAR = Object.freeze({ w: 6, h: 2, dark: 0.45 }); // the rows of the caption: the file's own colours from a copy of 6 x 2 px, darker
/** The frames in which the file comes in from above while he moves down, and goes again. */
export const SLIDE = 10;
const HOLD = 6; // of those frames
const even = (n) => 2 * Math.round(n / 2);
const within = (x, a, b) => Math.min(b, Math.max(a, x));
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

/** The place a file really stands in: a print would hang by a guess, maybe on his face, while nobody measured his head (`measured` false); it stands above him then. */
export const standsAs = (place, measured) => (place === 'print' && measured === false ? 'above' : place);

/** Whether a file as wide as w is so much taller than h that filling it would cut away more than is allowed. */
export const tooTall = ({ iw, ih }, { w, h }) => h / ((w * ih) / iw) < 1 - MOST_CUT;

/**
 * Where a file of iw x ih above him ends (`seam`), and he under it: the file has the rows down to `up`, the caption those from there to the seam (its lowest row:
 * captionBottom), and his whole picture (the 1080x1920 he stands in elsewhere) lies at `scale`, in the middle, with its top at row `y`.
 * half (src/media/over-captions.js halfOf): the rows of his hair and chin, the `line` his chin stays above, the lowest seam, the rows of a caption, and `top`, where the
 * platform's icons end. His size is as he filmed it: the seam goes up for his head, and only when no room for the file would be left he gets smaller,
 * down to the size at which his picture still reaches the bottom of the frame.
 */
export function seamFor({ hair, chin, line, lowest, cap, top }, { iw, ih }) {
  const rows = (W * ih) / iw;
  const head = chin - hair;
  const most = Math.min(lowest, top + rows + MARGIN + cap);
  const seam = 2 * Math.floor(within(line - AIR - head, Math.min(most, cap + Math.min(rows + 2 * MARGIN, LEAST_UP)), most) / 2);
  const scale = Math.max(1 - seam / H, Math.min(1, (line - AIR - seam) / head));
  const air = Math.max(AIR, (line - seam - scale * head) / 2);
  return { seam, up: seam - cap, captionBottom: seam - 8, scale, y: even(within(seam + air - scale * hair, H * (1 - scale), seam)) };
}

/**
 * The same rule for a split screen with its clip on top: the row the clip ends at (`seam`), and where his face sits in his part under it (0 to 1), so that his hair is
 * whole and his chin stays above the `line`. `head` as it was measured (his-place.js headInSplit). A split shows him at his own size: when his head has no room for
 * both, his hair is whole. `least`: the row the clip needs.
 */
export function seamUnder({ headTop, neck, faceY }, { line, lowest, cap, top, least = 0 }) {
  const [hair, chin] = [Math.max(0, headTop * H), Math.min(H, neck * H)];
  const seam = Math.min(lowest, Math.max(least, seamFor({ hair, chin, line, lowest, cap, top }, { iw: W, ih: H }).seam));
  const air = Math.max(AIR, (line - seam - (chin - hair)) / 2);
  return { seam, faceAt: (air + faceY * H - hair) / (H - seam) };
}

/** His picture at `scale` in whole columns, and the free ones at each side of it: an even number, or his wall gets other colours there. */
export function sizeAt(scale) {
  const side = 2 * Math.round((W * (1 - scale)) / 4);
  return { side, w: W - 2 * side, h: even(H * scale) };
}
/** From so many free columns on the wall in them is soft; a narrower strip is only mirrored. */
export const SOFT_SIDE = 12;
/** Up to so many free columns the wall in them is his picture mirrored; in wider ones his head would stand again (made smaller it is always some 750 rows tall), so there its outermost column goes on. */
export const MIRROR_SIDE = 100;

/** Where a file that is shown whole stands in the `up` rows above the caption: at the width of the video if it can, right over the caption. */
export function boxAbove({ iw, ih }, up) {
  const h = even(Math.min((W * ih) / iw, up - 2 * MARGIN));
  return { x: 0, y: up - MARGIN - h, w: W, h };
}

/**
 * How far it has come in at frame k of the `frames` it stands: 0 to 1 (there). `arrives`, `leaves`: false where another picture touches it or the video ends.
 * `rest`: how many frames of it come after a section that ends before it does.
 */
export function slideAt(k, frames, { arrives, leaves, rest = 0 }) {
  if (frames + rest < 3 * SLIDE) return 1;
  const part = Math.min(1, arrives ? (k + 1) / SLIDE : 1, leaves ? (frames + rest - k) / SLIDE : 1);
  return 1 - (1 - part) ** 3;
}

/** The seconds at its start and at its end in which no caption stands above him: its row still lies on his hair then. */
export const holdOf = (frames, { arrives, leaves, rest = 0 }) => [arrives && HOLD, leaves && HOLD - rest].map((held) => (frames + rest >= 3 * SLIDE ? Math.max(0, held) / 30 : 0));

/**
 * fillOf for the part above him. A file that fits there at the width of the video stands whole. A picture that is too tall for it would be a strip there, with words nobody can read: it is as wide
 * as the video, and `focus` is where it has come at second `at` of the `seconds` it stands. `glide`: its { way (px), rest, moves (s) },
 * or none when it stands too short to be read on the way: then its top stays. A clip, and what was made with AI (`whole`), is as before.
 */
export function fillAbove(size, box, { seconds, at = 0, whole = false, moving = false }) {
  if ((box.w * size.ih) / size.iw <= box.h) return { fit: true };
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
