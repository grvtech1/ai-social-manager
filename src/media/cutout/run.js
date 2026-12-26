// Cuts him out of a run of pictures, one after the other: where he roughly is, the empty wall in this picture's light, the
// cut-out, and the numbers of its check. No files and no models here: the worker hands both in, a test hands in its own.
import { calm, fastParts, faultsOf, measured, offWall, trembleOf } from './check.js';
import { knownAt, layPicture, layWall, matchLight, pictureOf, smallSize } from './light.js';
import { enlarge, grown, marked, shrink } from './pixels.js';

export const FINDER = Object.freeze({ width: 256, height: 448 }); // the picture size of the small model that says where he is
const EVERY = 5; // he is looked for on every 5th picture: only the light is matched by it, and it leaves REACH around him out
const REACH = 8; // pixels of the small copy

/** A picture as the small model reads it: three planes, -1 to 1. */
export const finderInput = (picture, size) => shrink(picture, { ...size, step: 4, planes: 3 }, FINDER).map((v) => Math.round(v) / 127.5 - 1);

/** Where he may be, as a mask of the small copy: everything the small model gives him, and `reach` pixels around it. */
export function whereHeIs(found, size, reach = REACH) {
  const small = smallSize(size);
  const share = enlarge(found, FINDER, small);
  return grown(marked(share.length, (i) => share[i] >= 0.05), small, reach);
}

function bytes(plane) { // a loop: Uint8Array.from takes half a second for a picture
  const out = new Uint8Array(plane.length);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round(Math.min(1, Math.max(0, plane[i])) * 255);
  return out;
}

/** The check of the middle one of up to three pictures in a row, once the picture after it is there. */
function checkOf([before, now, after], area) {
  const others = [before, after].filter(Boolean).map((p) => p.grey);
  const row = faultsOf({ alpha: now.alpha, off: now.off, known: now.known, fast: fastParts(now.grey, others, area.size), mixed: now.mixed, picture: now.picture }, area);
  const all = before?.alpha && after?.alpha;
  return { ...row, ...(all ? trembleOf([before.alpha, now.alpha, after.alpha], [before.grey, now.grey, after.grey], area, now.mixed) : { flicker: null, pop: 0 }) };
}

/**
 * `pictures`: RGBA pictures in order (an async iterator): `lead` that are only looked at for movement, the `count` to cut
 * out, then one more when the video has it. wallOf(i): the empty wall (openWall) picture i stands before. nets: { find(input)
 * -> where he is (a FINDER plane), cut(picture, wall) -> his cut-out, 0 to 1 }. keep(i, alpha) gets each cut-out, 0 to 255.
 * `place`: where the effect is (placeOf in check.js), null: the check looks at the whole picture.
 * Returns { rows: the check's numbers per picture, wall: the wall as the first picture sees it (RGBA) }.
 */
export async function cutRun({ pictures, lead = 0, count, size, place = null, wallOf, nets, keep, progress = () => {} }) {
  const area = measured(size, place);
  const [src, bgr] = [new Float32Array(size.width * size.height * 3), new Float32Array(size.width * size.height * 3)];
  const rows = [];
  let held = []; // three pictures at most, the last one the newest
  let him = null;
  let wall = null;
  let i = -lead;
  for await (const picture of pictures) {
    const now = { grey: calm(picture, area.size) };
    if (i >= 0 && i < count) {
      if (i % EVERY === 0) him = whereHeIs(await nets.find(finderInput(picture, size)), size);
      const empty = wallOf(i);
      const light = matchLight(empty, picture, him);
      layWall(bgr, empty, light);
      wall ??= pictureOf(bgr, size);
      now.off = offWall(picture, bgr, size, area.size);
      now.known = knownAt(empty, light.shift);
      now.mixed = empty.mixed;
      if (!place) now.picture = picture;
      const alpha = bytes(await nets.cut(layPicture(src, picture, size), bgr)).fill(0, 0, empty.copied * size.width); // a soft copy of him is not him
      keep(i, alpha);
      now.alpha = alpha.subarray(0, area.size.width * area.size.height);
      progress(i + 1);
    }
    held = [...held, now].slice(-3);
    const middle = held.at(-2);
    if (middle?.alpha) rows.push(checkOf([held.at(-3), middle, now], area));
    i += 1;
  }
  if (i < count) throw new Error('The video is shorter than this effect needs.');
  if (held.at(-1)?.alpha) rows.push(checkOf([held.at(-2), held.at(-1), undefined], area));
  return { rows, wall };
}
