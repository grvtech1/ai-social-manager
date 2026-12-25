// Stamp: how large its slip of paper is and where it may land. Pure, in px of a 1080 x 1920 picture.
// It never lands on his face, hands or mic (as the camera shows him), on the captions, the buttons or marked words: not
// at rest, and not on its way down.
import { coverProblem } from './rules.js';

export const ENTRY = Object.freeze({ scale: 1.22, turn: 0.11, rise: 24 }); // the first pose (blocks/ink.js)
const WIDEST = 600; // the slip at rest; on its first pose it still fits between the edges
const AREA = Object.freeze({ x: 40, y: 220, w: 1000, h: 960 }); // below the top bar, above the app's lower captions
const ADVANCE = 0.72; // an ample width of a capital of Inter ExtraBold, in text sizes; the drawing fits itself inside

/** The slip for a word at a text size: { w, h, size }. A long word is printed smaller. */
export function stampSize(text, size) {
  const at = Math.min(size, WIDEST / (text.length * ADVANCE + 0.9));
  return { w: (text.length * ADVANCE + 0.9) * at, h: 1.55 * at, size: at };
}

const CROWN = 330; // from his eyes up to the top of his hair, with room for his head to move during a take
// without the app's measurement of him: his head, and everything below it (beard, mic, hands)
const guessed = (face) => [
  { x: face.x * 1080 - 250, y: face.y * 1920 - CROWN, w: 500, h: CROWN + 350 },
  { x: face.x * 1080 - 330, y: face.y * 1920 + 350, w: 660, h: 1920 },
];

/**
 * Where he is while something lies on the picture: the app's boxes of him, or the guess, as the camera shows them.
 * views: [[s, tx, ty]] from blocks/camera.js, one per frame.
 */
export function keptClear({ face, him, views }) {
  const own = him?.boxes?.length ? him.boxes : guessed(face);
  return views.flatMap(([s, tx, ty]) => own.map((b) => ({ x: (b.x - tx * 1080) / s, y: (b.y - ty * 1920) / s, w: b.w / s, h: b.h / s })));
}

/**
 * The centre the slip lands on, or null when the picture has no free place.
 * { face: { x, y } fractions, him?: { boxes }, zones?: [{ name, x, y, w, h }], seed,
 *   views?: [[s, tx, ty]] how the camera shows the picture while the slip is up (blocks/camera.js) }
 */
export function placeStamp({ w, h }, turn, { face, him, zones = [], seed, views = [[1, 0, 0]] }) {
  const steep = Math.max(Math.abs(turn), Math.abs(turn + ENTRY.turn));
  const wide = (w * Math.cos(steep) + h * Math.sin(steep)) * ENTRY.scale;
  const high = (h * Math.cos(steep) + w * Math.sin(steep)) * ENTRY.scale;
  // it rests inside AREA; on its way down, larger for a few frames, it need only stay inside the picture
  const rest = h * Math.cos(turn) + w * Math.abs(Math.sin(turn));
  const [left, right] = [AREA.x + wide / 2, AREA.x + AREA.w - wide / 2];
  const [top, bottom] = [AREA.y + rest / 2, AREA.y + AREA.h - rest / 2];
  const sides = seed & 1 ? [right, left] : [left, right];
  const seen = keptClear({ face, him, views });
  const crown = Math.min(...views.map(([s, , ty]) => (face.y * 1920 - CROWN - ty * 1920) / s));
  const head = crown - high / 2 - 8; // just over his head
  const spots = [
    [face.x * 1080, head], ...sides.map((x) => [x, head]), [face.x * 1080, top], ...sides.map((x) => [x, top]),
    ...[0.35, 0.6, 1].flatMap((share) => sides.map((x) => [x, top + share * (bottom - top)])),
  ];
  for (const [x, y] of spots) {
    const at = { x: Math.min(right, Math.max(left, x)), y: Math.min(bottom, Math.max(top, y)) };
    const box = { x: at.x - wide / 2, y: at.y - high / 2 - ENTRY.rise, w: wide, h: high + ENTRY.rise };
    if (!coverProblem([box], { zones, him: { boxes: seen } })) return at;
  }
  return null;
}
