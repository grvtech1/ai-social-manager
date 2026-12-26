// Drawn pictures for the cut-out tests: a dark shape with thin lines as hair in front of a light wall, with noise and a
// light that changes slowly. No person, no photo.
export const SIZE = Object.freeze({ width: 360, height: 640 });

/** Numbers that look random and are the same on every run. */
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const solid = (distance, edge = 1.6) => Math.min(1, Math.max(0, 0.5 - distance / edge)); // a camera's edge: a pixel and a half wide
const oval = (x, y, rx, ry) => (Math.hypot(x / rx, y / ry) - 1) * Math.min(rx, ry);
const block = (x, y, w, h) => Math.max(Math.abs(x) - w, Math.abs(y) - h);

/** The wall at a place: plaster, a poster, a shelf with things on it. The same wherever the camera looks from. */
function wallAt(x, y, { width, height }) {
  const plaster = 196 + 9 * Math.sin(x / 41 + 1) + 7 * Math.sin(y / 57 + x / 90) + 3 * Math.sin(x / 7.3) * Math.sin(y / 9.1);
  const poster = solid(block(x - width * 0.16, y - height * 0.13, width * 0.09, height * 0.07));
  const shelf = solid(block(x - width * 0.8, y - height * 0.2, width * 0.15, height * 0.007));
  const thing = solid(oval(x - width * 0.78, y - height * 0.165, width * 0.03, height * 0.03));
  const mix = (base, colour, share) => base + (colour - base) * share;
  return [[60, 96, 72], [94, 70, 110], [150, 62, 48]].map(([a, b, c], p) => mix(mix(mix(plaster - 6 * p, a, poster), b, shelf), c, thing));
}

/** A chair beside the lower half of him, which nobody had put there yet when the wall was filmed. */
const chairAt = (x, y, { width, height }) => solid(block(x - width * 0.79, y - height * 0.87, width * 0.15, height * 0.17));
const CHAIR = [128, 96, 74];

/** How much of him is at a place, 0 to 1, and what colour he has there. Hair: thin lines out of the top of his head. */
function himAt(x, y, { width, height }, edge) {
  const [cx, cy, rx, ry] = [width * 0.5, height * 0.3, width * 0.13, height * 0.095];
  const head = solid(oval(x - cx, y - cy, rx, ry), edge);
  const neck = solid(block(x - cx, y - height * 0.41, width * 0.05, height * 0.05), edge);
  const body = solid(oval(x - cx, y - height * 0.8, width * 0.34, height * 0.36), edge);
  const angle = Math.atan2(x - cx, cy - y);
  const line = Math.abs(((angle * 14 + 200.5) % 1) - 0.5) / 14 * Math.hypot(x - cx, y - cy); // to the nearest hair line, in pixels
  const hair = Math.abs(angle) < 1.2 && oval(x - cx, y - cy, rx + 9, ry + 9) < 0 ? Math.min(1, Math.max(0, 1.1 - line)) : 0;
  const share = Math.max(head, neck, body, hair);
  const colour = body >= Math.max(head, neck, hair) ? [38, 44, 66] : hair > Math.max(head, neck) ? [30, 26, 30] : [98, 70, 60];
  return { share, colour, shirt: body >= Math.max(head, neck, hair) };
}

/**
 * One picture. `him`: false = the empty wall. `chair`: one stands beside him. `side`: how far he moved to the right. `camera`: [dx, dy] of the picture.
 * `shirt`: his shirt is this many levels darker than the wall behind it, null: a dark one. `edge`: how wide his edge is, in pixels.
 * `zoom`: a punch-in on the middle. `light`: one number per colour; `tilt`: how much brighter the right side is than the left. `noise`: grain, 0 = none.
 * Returns { picture: RGBA, truth: his real cut-out, 0 to 255 }.
 */
export function draw({ size = SIZE, him = true, chair = false, side = 0, camera = [0, 0], zoom = 1, shirt = null, edge = 1.6, light = [1, 1, 1], tilt = 0, noise = 2, seed = 1 } = {}) {
  const { width, height } = size;
  const next = random(seed);
  const picture = Buffer.alloc(width * height * 4, 255);
  const truth = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const [u, v] = [(x - width / 2) / zoom + width / 2 - camera[0], (y - height / 2) / zoom + height / 2 - camera[1]];
      const seat = chair ? chairAt(u, v, size) : 0;
      const wall = wallAt(u, v, size).map((c, p) => c + (CHAIR[p] - c) * seat);
      const his = him ? himAt(u - side, v, size, edge) : { share: 0, colour: wall };
      const [share, colour] = [his.share, his.shirt && shirt !== null ? wall.map((c) => c - shirt) : his.colour];
      truth[i] = Math.round(share * 255);
      const bright = 1 + tilt * (x / width - 0.5);
      const grain = noise * (next() + next() + next() - 1.5) * 2;
      for (let p = 0; p < 3; p += 1) picture[i * 4 + p] = Math.min(255, Math.max(0, Math.round((wall[p] + (colour[p] - wall[p]) * share) * light[p] * bright + grain)));
    }
  }
  return { picture, truth };
}

/** A list as the pictures of a video come: one after the other. */
export async function* oneByOne(list) { for (const item of list) yield typeof item === 'function' ? item() : item; }

/** The two models of the cut-out, stood in for by what the drawn wall allows: he is wherever the picture is not the wall. */
export const drawnNets = (size, finder) => ({
  /** Pictures of the drawn wall are light, he is dark. */
  find: async (input) => {
    const count = finder.width * finder.height;
    const dark = new Float32Array(count);
    const from = Math.round(finder.height * 0.2);
    for (let i = from * finder.width; i < count; i += 1) dark[i] = input[i] + input[count + i] + input[2 * count + i] < -0.6 ? 1 : 0;
    return dark;
  },
  /** How far each pixel is from the wall, against how far his nearest full colour would be: his share of the pixel. */
  cut: async (picture, wall) => {
    const count = size.width * size.height;
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const off = Math.max(Math.abs(picture[i] - wall[i]), Math.abs(picture[count + i] - wall[count + i]), Math.abs(picture[2 * count + i] - wall[2 * count + i]));
      out[i] = Math.min(1, Math.max(0, (off * 255 - 18) / 70));
    }
    return out;
  },
});
