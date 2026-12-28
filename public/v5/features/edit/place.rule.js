// Where he stands in a video that is built round his face: one rule for the render, the cover, his cut-out, the player and the
// sketch. His picture stays as he filmed it, and comes down only as far as something planned above his hair needs. Every row is a
// row of the finished frame (1080 x 1920); faceY, headTop and neck are shares of the height of his own picture.
const W = 1080;
const H = 1920;
/** The middle of his face when cards lie above him or the title stands behind his head: that look keeps the upper half for them. */
export const CARDS_AT = 0.56;
/** A picture is pushed down by at most this share of the height. */
export const MAX_SHIFT = 0.25;
const HIGH_FACE = 0.3; // hair under the platform's icons brings his face down to here at most
const HAIR_OVER_FACE = 330; // where his hair is taken to be, over the middle of his face, while nobody measured it
const CHIN_UNDER_FACE = 240; // and his chin, under it
/** Between his hair and what stands above it. */
export const HAIR_GAP = 30;
/** Between his eyes and the middle of his face, as a share of the frame, while nobody measured his outline. */
export const EYES_OVER_FACE = 0.05;
const HAIR_MARGIN = 24; // rows over his hair that are not mirrored into the wall above him: loose hair, a small nod
const LEAST_ROWS = 16; // of a head cut by the top edge
/**
 * His wall above his picture gets softer in two steps, [blur in px, where in the gap it begins, where it is complete] (0 at his picture, 1 at the top of the frame):
 * one strong blur alone leaves sharp edges shining through it.
 */
export const WALL_SOFTER = Object.freeze([[10, 0.02, 0.4], [36, 0.3, 0.95]]);
/** What a video plans above him: cards, its opening title, his cut-out (the title can stand behind his head), and the row his hair has to stay under. */
export const NOTHING_ABOVE = Object.freeze({ cards: false, title: false, cutOut: false, hair: 0 });
/** The row his hair has to stay under so that the smallest slip of any stamp lies over it (footage-fx/core/stamp.js, which refuses one that would cover him). */
const STAMP_HAIR = 490;
/** What is above him when a stamp over his words comes to it. */
export const withStamp = (above) => ({ ...above, hair: Math.max(above.hair, STAMP_HAIR) });

/**
 * Where a picture of iw x ih goes in a w x h frame so that the face (faceY of the picture's height) lands at `at`: it covers the
 * frame, is cut from cropY, and is pushed down by `shift` px when the face sits too high to get there by cutting alone.
 */
export function facePlacement({ iw, ih, w = W, h = H, faceY, at = CARDS_AT, maxShift = MAX_SHIFT }) {
  const scale = Math.max(w / iw, h / ih);
  const tall = ih * scale;
  const want = faceY * tall - h * at;
  if (want >= 0) return { scale, cropY: Math.round(Math.min(want, tall - h)), shift: 0 };
  return { scale, cropY: 0, shift: Math.round(Math.min(-want, h * maxShift) / 2) * 2 };
}

/** The look in which the upper half is not his: cards over him, or the title behind his head (that one needs his cut-out). */
export const standsLow = (above) => above.cards || (above.title && above.cutOut);

/**
 * His own place: cut as the player cuts it (the middle), a low face up to CARDS_AT, and down by the pixels that are missing above his hair. A head that the edge
 * of his picture cuts off (`cutOff`) is not pushed down: lower, everybody would see where it ends.
 */
function ownPlace({ tall, middle, hair, needs, safeTop, cutOff }) {
  const spare = tall - H;
  const cut = Math.max(spare / 2, Math.min(spare, middle - H * CARDS_AT));
  const icons = Math.min(safeTop - (hair - cut), H * HIGH_FACE - (middle - cut));
  const down = Math.min(Math.max(0, icons, needs - (hair - cut)), Math.max(0, H * CARDS_AT - (middle - cut)), H * MAX_SHIFT);
  const fromCut = Math.min(down, cut);
  return { cropY: Math.round(cut - fromCut), shift: cutOff ? 0 : Math.round((down - fromCut) / 2) * 2 };
}

/**
 * The height his face is framed by: his own choice in "How it looks" (the video's number, when it is not simply the one of Setup),
 * else as it was measured, else the number of Setup.
 */
export const framedBy = (settings, pkg, face) => {
  const [his, usual] = [pkg.presenter?.focusY, settings.presenter.focusY];
  return his !== undefined && his !== null && his !== usual ? his : face?.faceY ?? usual;
};

/** A head measured in the 9:16 middle of a picture (as the player and the joined takes show it), as shares of the height of the whole picture. */
export function ownFace(face, { iw, ih }) {
  const over = Math.max(1, ((ih / iw) * W) / H); // how many times as tall as the frame
  const own = (y) => (over === 1 ? y : (y + (over - 1) / 2) / over);
  return face && { faceY: own(face.faceY), headTop: own(face.headTop), neck: own(face.neck) };
}

/**
 * His place in the finished frame. `face` = his head as it was measured in this take, or null: then `focusY` says where his face
 * is, and a guess moves nobody (what is planned above him gets smaller instead, or waits: src/content/his-face.js). With cards over him he is framed by `focusY`
 * (framedBy). Returns the cut and the push of his picture and where he ends up: faceAt (0-1 of the frame), hairAt and neckAt (rows;
 * no neck without a measured one).
 */
export function hisPlace({ iw, ih, focusY, face = null, above = NOTHING_ABOVE, safeTop = 220 }) {
  const scale = Math.max(W / iw, H / ih);
  const tall = ih * scale;
  const middle = (face?.faceY ?? focusY) * tall;
  const hair = face ? face.headTop * tall : middle - HAIR_OVER_FACE;
  const { cropY, shift } = standsLow(above)
    ? facePlacement({ iw, ih, faceY: focusY })
    : ownPlace({ tall, middle, hair, needs: face ? above.hair : 0, safeTop, cutOff: Boolean(face) && hair <= HAIR_MARGIN });
  const row = (y) => Math.round(y - cropY + shift);
  return { scale, cropY, shift, faceAt: (middle - cropY + shift) / H, hairAt: row(hair), neckAt: face ? row(face.neck * tall) : null, measured: Boolean(face) };
}

/** His place for a picture of iw x ih from what the app knows of the video, { above, head } (src/media/his-place.js); `faceY`: the height of the picture he is framed by. */
export function placeOf({ settings, pkg, known: { above, head }, size, cutOut = above.cutOut }) {
  const face = ownFace(head, size);
  const faceY = framedBy(settings, pkg, face);
  return { ...hisPlace({ ...size, focusY: faceY, face, above: { ...above, cutOut }, safeTop: settings.production.safeArea.top }), faceY };
}

/** The row his chin is taken to end at, while nobody measured it. */
export const guessedChin = ({ faceAt }) => Math.round(faceAt * H) + CHIN_UNDER_FACE;

/** The row of his picture (not moved yet) down to which there is only wall over his hair. A head that nobody measured may be larger than it is taken to be: half of it, then. */
export const wallEnds = ({ hairAt, shift, measured }) => (hairAt - shift) * (measured ? 1 : 0.5);

/** How many rows of his picture (not moved yet) go on upwards as his wall when it ends at row `hair`, and how often they are repeated for `shift` rows. */
export function wallRows(shift, hair) {
  const rows = Math.min(shift, Math.max(LEAST_ROWS, 2 * Math.round((hair - HAIR_MARGIN) / 2)));
  return { rows, times: Math.ceil(shift / rows) };
}

/** How much of the blurred copy of a step lies on the wall at `up` (0 at his picture, 1 at the top of the frame). */
export const softAt = ([, begins, whole], up) => { const u = Math.min(1, Math.max(0, (up - begins) / (whole - begins))); return u * u * (3 - 2 * u); };

/** The lowest row his chin reaches in a place that was measured. `punch`: how much the punch-in grows his picture round his face (0: it does not). */
export const chinAt = (place, punch) => Math.min(H - 1, Math.round(place.neckAt + punch * (place.neckAt - place.faceAt * H)));
