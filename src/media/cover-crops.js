// Three intentional crops of one real frame of the take (P09 D4): close, medium, wide. Pure: numbers in, numbers out.
// The picture is the take's own pixels and is never enlarged (placePicture caps the zoom at 1); a crop only chooses how large
// his face sits and where his eyes fall. The eyes always sit inside the safe area and under the band reserved for the cover line
// (the key number), so no word is ever drawn over them.
import { EYE_AT, SAFE, placePicture } from './thumbnail.js';
import { H, W } from './slides.js';

/** The cover line's band (px on the 1080 wide cover), from the top of the safe area (thumbnail.js puts the words there): about two lines of 150 px. It is a layout band for the eyes, not the phone floor. */
export const KEY_BAND = Object.freeze({ top: SAFE.top + 10, bottom: SAFE.top + 10 + 360 });
const EYES_CLEAR = 30; // px between the words and the eyes (the same gap thumbnail.js keeps)

const PRESETS = Object.freeze([
  { name: 'close', faceHeight: 720, eyesY: 1160 },
  { name: 'medium', faceHeight: 580, eyesY: 1110 },
  { name: 'wide', faceHeight: 450, eyesY: 1050 },
]);

const r = (v) => Math.round(v);
const SAME_SIZE = Object.freeze({ kind: 'same_size', sentence: 'This video is already cover size, so there is one crop, not three.' });

function crop(frame, { name, faceHeight, eyesY }) {
  const { width: iw, height: ih, face } = frame;
  const probe = placePicture({ iw, ih, face, faceHeight, faceY: 0 }); // the scale does not depend on where the face goes
  const faceY = eyesY + probe.faceH * (0.5 - EYE_AT);
  const place = placePicture({ iw, ih, face, faceHeight, faceY });
  const eyes = place.faceAt.y - place.faceH * (0.5 - EYE_AT);
  // The part of the take that is shown (a picture moved down leaves a plain band at the top of the cover).
  const top = Math.max(0, place.y);
  const window = { x: r(-place.x / place.scale), y: r(-Math.min(0, place.y) / place.scale), w: r(W / place.scale), h: r((H - top) / place.scale) };
  const fits = eyes >= SAFE.top && eyes <= SAFE.bottom && eyes - EYES_CLEAR > KEY_BAND.bottom;
  const issues = fits ? [] : ['his eyes do not fit under the cover line in this crop: pick another moment'];
  return Object.freeze({ name, faceHeight, faceY: r(faceY), place, window: Object.freeze(window), eyesY: r(eyes), issues: Object.freeze(issues) });
}

/**
 * The three crops of `frame` = { width, height, face: { cx, cy, h } } (the picker's record): [{ name, faceHeight, faceY, place, window, eyesY, issues }].
 * A frame that is not bigger than the cover draws all three at one scale: they would look alike, so only `medium` is returned, with the
 * issue { kind: 'same_size', sentence }.
 */
export function coverCrops(frame) {
  const all = PRESETS.map((preset) => crop(frame, preset));
  if (!all.every((c) => c.place.scale === all[0].place.scale)) return Object.freeze(all);
  const medium = all.find((c) => c.name === 'medium');
  return Object.freeze([Object.freeze({ ...medium, issues: Object.freeze([SAME_SIZE, ...medium.issues]) })]);
}
