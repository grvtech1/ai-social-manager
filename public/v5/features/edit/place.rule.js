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
/** What a video plans above him: cards, its opening title, his cut-out (the title can stand behind his head), and the row his hair has to stay under. */
export const NOTHING_ABOVE = Object.freeze({ cards: false, title: false, cutOut: false, hair: 0 });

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

/** His own place: cut as the player cuts it (the middle), a low face up to CARDS_AT, and down by the pixels that are missing above his hair. */
function ownPlace({ tall, middle, hair, needs, safeTop }) {
  const spare = tall - H;
  const cut = Math.max(spare / 2, Math.min(spare, middle - H * CARDS_AT));
  const icons = Math.min(safeTop - (hair - cut), H * HIGH_FACE - (middle - cut));
  const down = Math.min(Math.max(0, icons, needs - (hair - cut)), Math.max(0, H * CARDS_AT - (middle - cut)), H * MAX_SHIFT);
  const fromCut = Math.min(down, cut);
  return { cropY: Math.round(cut - fromCut), shift: Math.round((down - fromCut) / 2) * 2 };
}

/**
 * His place in the finished frame. `face` = his head as it was measured in this take, or null: then `focusY` says where his face
 * is, and a guess moves nobody (what is planned above him gets smaller instead). Returns the cut and the push of his picture and
 * where he ends up: faceAt (0-1 of the frame), hairAt and neckAt (rows; no neck without a measured one).
 */
export function hisPlace({ iw, ih, focusY, face = null, above = NOTHING_ABOVE, safeTop = 220 }) {
  const scale = Math.max(W / iw, H / ih);
  const tall = ih * scale;
  const faceY = face?.faceY ?? focusY;
  const middle = faceY * tall;
  const hair = face ? face.headTop * tall : middle - HAIR_OVER_FACE;
  const { cropY, shift } = standsLow(above)
    ? facePlacement({ iw, ih, faceY })
    : ownPlace({ tall, middle, hair, needs: face ? above.hair : 0, safeTop });
  const row = (y) => Math.round(y - cropY + shift);
  return { scale, cropY, shift, faceAt: (middle - cropY + shift) / H, hairAt: row(hair), neckAt: face ? row(face.neck * tall) : null, measured: Boolean(face) };
}
