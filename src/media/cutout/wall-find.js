// The empty wall of a take, found in its own pictures. Best is the empty room before he sits down (or after he left): the
// middle value of a few such pictures. Without it, the middle value of many pictures in which he sits here and there:
// that shows only what he uncovers by moving. Nothing is made up: what was never seen is marked as not known.
import { cameraShift } from './camera.js';
import { cameraOf, layWall, LEAST_SURE, pictureOf, smallSize } from './light.js';
import { blur, enlarge, grown, shrink } from './pixels.js';
import { finderInput, whereHeIs } from './run.js';

const EMPTY = 0.02; // the small model finds him in less than this share of an empty room
const LEAST = 3; // pictures of the empty room, or of one place of the wall
const KEEP = 8;
// Where to look. `patience`: after so many pictures with him in them there is no empty room to wait for.
const START = { from: 0, seconds: 12, perSecond: 3, patience: 12 };
const END = { seconds: 6, perSecond: 3 };
const SPREAD = 40; // pictures over the whole take when he is in all of them
const ZONE = 0.6; // how much of the wall beside him is known is told for this part of the picture: below it he sits on his chair
const AROUND_HIM = 7; // pixels of the small copy (28 of the picture) that are not taken for wall
const STEADY = { response: LEAST_SURE, pixels: 14 }; // a picture the camera moved further in, or that does not match, is not used

const AS_IT_IS = { gain: [0, 1, 2].map(() => Float32Array.of(1)), coarse: { width: 1, height: 1 } };

/** The picture laid onto the reference; null when its camera moved too far. */
function laid(picture, reference, size, tensor, him = null) {
  const { dx, dy, response } = cameraShift(reference, cameraOf(picture, size, him));
  if (response < STEADY.response || Math.max(Math.abs(dx), Math.abs(dy)) > STEADY.pixels) return null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.05) return picture;
  return pictureOf(layWall(tensor, { picture, size }, { ...AS_IT_IS, shift: { dx: -dx, dy: -dy } }), size);
}

const middleOf = (values, n) => {
  for (let i = 1; i < n; i += 1) { // few values: sorted where they stand
    const v = values[i];
    let k = i;
    for (; k > 0 && values[k - 1] > v; k -= 1) values[k] = values[k - 1];
    values[k] = v;
  }
  return n % 2 ? values[(n - 1) / 2] : Math.round((values[n / 2 - 1] + values[n / 2]) / 2);
};

/** Per pixel the middle value of all pictures that show the wall there. `hidden`: per picture a small mask of where he may be. */
function middlePicture(pictures, size, hidden = null) {
  const small = smallSize(size);
  const picture = Buffer.alloc(size.width * size.height * 4, 255);
  const known = new Uint8Array(size.width * size.height);
  const values = new Uint8Array(pictures.length);
  const showing = new Uint8Array(pictures.length); // which of them show the wall at this place
  for (let y = 0; y < size.height; y += 1) {
    const row = Math.min(small.height - 1, Math.floor((y * small.height) / size.height)) * small.width;
    for (let x = 0; x < size.width; x += 1) {
      const i = y * size.width + x;
      const cell = row + Math.min(small.width - 1, Math.floor((x * small.width) / size.width));
      let n = 0;
      for (let k = 0; k < pictures.length; k += 1) if (!hidden?.[k][cell]) { showing[n] = k; n += 1; }
      if (n < LEAST) continue;
      known[i] = 1;
      for (let p = 0; p < 3; p += 1) {
        for (let k = 0; k < n; k += 1) values[k] = pictures[showing[k]][i * 4 + p];
        picture[i * 4 + p] = middleOf(values, n);
      }
    }
  }
  return { picture, known };
}

const share = (found) => found.reduce((n, v) => n + (v > 0.5 ? 1 : 0), 0) / found.length;

/** The empty room in these pictures, or null. The pictures right beside him (he comes in, he goes out) are not used. */
export async function emptyRoom(pictures, { size, nets, patience = Infinity }) {
  let room = [];
  let cameFrom = false; // he was in the picture before this run of empty ones
  let withHim = 0;
  const usable = (followed) => room.slice(cameFrom ? 1 : 0, followed ? -1 : undefined);
  let found = null;
  for await (const picture of pictures) {
    if (share(await nets.find(finderInput(picture, size))) < EMPTY) {
      room = [...room, picture].slice(-KEEP);
      continue;
    }
    if (usable(true).length >= LEAST) { found = usable(true); break; }
    room = [];
    cameFrom = true;
    withHim += 1;
    if (withHim >= patience) break;
  }
  const shown = found ?? (usable(false).length >= LEAST ? usable(false) : null);
  if (!shown) return null;
  const reference = cameraOf(shown[shown.length >> 1], size);
  const tensor = new Float32Array(size.width * size.height * 3);
  const steady = shown.map((p) => laid(p, reference, size, tensor)).filter(Boolean);
  return steady.length >= LEAST ? middlePicture(steady, size).picture : null;
}

/** What was never seen, filled softly from what lies around it. It stays marked as not known. */
function guessed(picture, known, size) {
  const small = smallSize(size);
  const coarse = { width: Math.round(small.width / 4), height: Math.round(small.height / 4) };
  const seen = shrink(known, size, coarse);
  const colour = Float32Array.from(picture, (v, i) => v * known[i >> 2]);
  const planes = shrink(colour, { ...size, step: 4, planes: 3 }, coarse);
  const count = coarse.width * coarse.height;
  const fill = new Float32Array(count * 3);
  const done = new Uint8Array(count);
  for (const reach of [1, 3, 8, 24, 80]) {
    const weight = blur(seen, coarse, reach);
    const softs = [0, 1, 2].map((p) => blur(planes.subarray(p * count, (p + 1) * count), coarse, reach));
    for (let i = 0; i < count; i += 1) {
      if (done[i] || weight[i] < 0.02) continue;
      done[i] = 1;
      for (let p = 0; p < 3; p += 1) fill[p * count + i] = softs[p][i] / weight[i];
    }
  }
  const out = Buffer.from(picture);
  for (let p = 0; p < 3; p += 1) {
    const wide = enlarge(fill.subarray(p * count, (p + 1) * count), coarse, size);
    for (let i = 0; i < known.length; i += 1) if (!known[i]) out[i * 4 + p] = Math.round(wide[i]);
  }
  return out;
}

/** How much of the wall right beside him was seen, in percent, over all pictures (only as far down as the check looks). */
function besideHim(bodies, known, size) {
  const small = smallSize(size);
  const seen = shrink(known, size, small);
  const rows = Math.round(small.height * ZONE) * small.width;
  let all = 0;
  let sure = 0;
  for (const body of bodies) {
    const near = grown(body, small, 2);
    for (let i = 0; i < rows; i += 1) if (near[i] && !body[i]) { all += 1; sure += seen[i] >= 0.5 ? 1 : 0; }
  }
  return all ? Math.round((100 * sure) / all) : 0;
}

/** The wall from pictures in which he sits here and there. */
export async function sittingWall(pictures, { size, nets }) {
  const tensor = new Float32Array(size.width * size.height * 3);
  const kept = [];
  let reference = null;
  for await (const picture of pictures) {
    const found = await nets.find(finderInput(picture, size));
    const hidden = whereHeIs(found, size, AROUND_HIM);
    reference ??= cameraOf(picture, size, hidden);
    const still = laid(picture, reference, size, tensor, hidden);
    if (still) kept.push({ picture: still, hidden, body: whereHeIs(found, size, 0) });
  }
  if (kept.length < LEAST) return null;
  const { picture, known } = middlePicture(kept.map((k) => k.picture), size, kept.map((k) => k.hidden));
  return { picture: guessed(picture, known, size), known, wallKnown: besideHim(kept.map((k) => k.body), known, size) };
}

/**
 * The empty wall of a take of `seconds`. look({ from, seconds, perSecond }) -> its pictures there (an async iterator).
 * Returns { picture (RGBA), known: a mask or null (all of it), wallKnown: percent right beside him, from }, or null.
 */
export async function findWall({ look, seconds, size, nets }) {
  const windows = [START, ...(seconds > START.seconds + END.seconds ? [{ ...END, from: seconds - END.seconds }] : [])];
  for (const { patience, ...window } of windows) {
    const picture = await emptyRoom(look({ ...window, seconds: Math.min(window.seconds, seconds) }), { size, nets, patience });
    if (picture) return { picture, known: null, wallKnown: 100, from: 'the empty room' };
  }
  const made = await sittingWall(look({ from: 0, seconds, perSecond: SPREAD / seconds }), { size, nets });
  return made && { ...made, from: 'the pictures he sits in' };
}
