// The printed effects: page close-up, marker line and stamp. Boxes come from the app with the effect ($box.* of a recipe):
//   effect.page = { ref, width, height }              the page picture, when the effect is on a page
//   effect.box = { passage: box, words: [box] }       page px on a page, else px of the 1080 x 1920 picture
import { cameraAt } from '../blocks/camera.js';
import { FPS } from './frames.js';
import { PAGE_RULES, isBox, pageLayout } from './page-layout.js';
import { coverProblem, zonesDuring } from './rules.js';
import { placeStamp, stampSize } from './stamp.js';

const PICK_PAGE = 'Pick a page for this close-up.';
const PICK_WORDS = 'Pick the words to mark.';
const SHORT = 'This is too close to the end of the video for a page.';
const UNDER_POPUP = 'A pop-up would cover the words of this page here.';
const UNDER_GAP = 16; // px between a pop-up and the first line of the close-up
const OFF_PICTURE = 'A marked word is outside the picture.';
const MANY = `Mark at most ${PAGE_RULES.wordsMost} words.`;
const BRIEF = 'The picture changes too soon after this word to mark it.';
const NO_WORD = 'Type the word for the stamp.';
const LATIN = 'The stamp prints English letters and numbers only.';
const NO_PLACE = 'There is no free place for a stamp here: it would cover your face, hands, mic, a pop-up or the captions.';
const HASTY = 'The picture changes too soon after this word for a stamp.';
const LEAST_MARK = 15; // frames a marker on the picture stays at least: less is a flash
const CUT_NEAR = 12; // frames: a page begins or ends on a cut this close instead of just beside it
const SHORTEST = 45; // frames: a passage cannot be read in less
const CENTRE = Object.freeze({ x: 540, y: 860 }); // where the passage lies
// The slip ends above this line: the app's lower captions (bottom 470 px up, two lines of 76 px) begin near y 1235.
const SLIP_BOTTOM = 1190;

/** Where the slip's centre goes so that no pop-up covers its words: moved down as far as `lowest`, else null. */
function clearOfPopups(sheet, y, lowest, zones) {
  const half = { w: sheet.w / 2 - PAGE_RULES.padding, h: sheet.h / 2 - PAGE_RULES.padding };
  const over = zones.filter((z) => z.name === 'popups' && z.x < CENTRE.x + half.w && z.x + z.w > CENTRE.x - half.w
    && z.y < y + half.h && z.y + z.h > y - half.h);
  if (!over.length) return y;
  const down = Math.max(...over.map((z) => z.y + z.h)) + UNDER_GAP + half.h;
  return down <= lowest ? down : null;
}

export function page({ track, set, span, clip, seed, given }) {
  const source = given.page;
  if (!source?.ref || !(source.width > 0) || !(source.height > 0)) return { refuse: PICK_PAGE };
  const made = pageLayout({ page: source, passage: given.box?.passage, words: given.box?.words });
  if (made.refuse) return made;

  const before = clip.cuts.filter((c) => c <= span.start && span.start - c <= CUT_NEAR);
  const startFrame = Math.max(1, before.length ? Math.max(...before) : span.start - track.lead);
  const wanted = set.hold === 'words' ? Math.max(span.end + track.tail, startFrame + track.least) : startFrame + Math.round(set.hold * FPS);
  const near = clip.cuts.filter((c) => c >= startFrame + track.least - CUT_NEAR && Math.abs(c - wanted) <= CUT_NEAR);
  const end = Math.min(clip.frames, near.length ? near[0] : wanted);
  const frames = end - startFrame;
  if (frames < SHORTEST) return { refuse: SHORT };

  const side = seed & 1 ? 1 : -1;
  const turn = side * track.turn * (0.75 + ((seed >>> 1) % 5) / 10);
  // how far below its centre the slip reaches at most: pushed, its near edge a little larger, one corner turned down
  const reach = (made.sheet.h / 2) * (1 + track.push) * 1.03 + (made.sheet.w / 2) * Math.abs(turn);
  const lowest = SLIP_BOTTOM - reach;
  const y = clearOfPopups(made.sheet, Math.min(CENTRE.y, lowest), lowest, zonesDuring(clip.zones, startFrame, end));
  if (y === null) return { refuse: UNDER_POPUP };
  return {
    startFrame,
    frames,
    tracks: [{
      place: 'page',
      at: startFrame,
      frames,
      ref: source.ref,
      width: source.width,
      height: source.height,
      passage: { ...given.box.passage },
      sheet: made.sheet,
      scale: made.scale,
      tiles: made.tiles,
      words: made.words,
      source: given.box.words.map((box) => ({ ...box })),
      reflowed: made.reflowed,
      pose: { x: CENTRE.x, y, turn, tilt: track.lean * set.tilt, push: track.push * set.push },
    }],
    moments: 1,
  };
}

/** Which printed word on the sheet each marked box is, or null when one of them is not in the passage. */
export function onSheet(sheet, boxes) {
  const found = boxes.map((box) => {
    const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
    const i = sheet.source.findIndex((w) => x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h);
    return sheet.words[i] ?? null;
  });
  return found.includes(null) ? null : found;
}

export function front({ track, set, span, clip, seed, given }) {
  const boxes = given.box?.words;
  if (!Array.isArray(boxes) || !boxes.length || !boxes.every(isBox)) return { refuse: PICK_WORDS };
  if (boxes.length > PAGE_RULES.wordsMost) return { refuse: MANY };
  const on = given.page?.ref ? 'page' : 'screen';
  if (on === 'screen' && boxes.some((b) => b.x < 0 || b.y < 0 || b.x + b.w > 1080 || b.y + b.h > 1920)) return { refuse: OFF_PICTURE };
  const startFrame = Math.max(1, span.start - 1);
  // on a page the strokes last as long as the page (core/plan.js sets that); on the picture they end with the shot
  const next = on === 'screen' ? clip.cuts.filter((c) => c > span.start) : [];
  const end = Math.min(clip.frames, ...next, span.end + track.tail);
  if (on === 'screen' && end - startFrame < LEAST_MARK) return { refuse: BRIEF };
  const covered = on === 'screen' && coverProblem(boxes, { zones: zonesDuring(clip.zones, startFrame, end), him: clip.him });
  if (covered) return { refuse: covered };
  return {
    startFrame,
    frames: end - startFrame,
    tracks: [{ place: 'front', on, ref: given.page?.ref, boxes: boxes.map((b) => ({ ...b })), words: span.words, step: set.step, stroke: set.stroke, colour: set.colour, seed: seed % 100000 }],
    moments: 1,
  };
}

const SHARES = [1, 0.85, 0.72]; // of the asked text size
export function stamp({ track, set, span, clip, face, seed, given }) {
  const text = set.word.trim().toUpperCase();
  if (!text) return { refuse: NO_WORD };
  if (!/^[\x20-\x7e₹]+$/.test(text)) return { refuse: LATIN };
  const contact = span.stress;
  const startFrame = Math.max(1, contact - track.lead, ...clip.cuts.filter((c) => c <= span.start));
  const next = Math.min(clip.frames, ...clip.cuts.filter((c) => c > startFrame));
  const end = Math.min(next, Math.max(span.end + track.tail, startFrame + track.least));
  if (end - startFrame < LEAST_MARK) return { refuse: HASTY };

  const turn = (seed & 1 ? 1 : -1) * track.lean * (0.7 + ((seed >>> 1) % 7) / 10);
  // what is on screen with it: the camera moves him, and marked words stay readable
  const up = (given.around ?? []).filter((other) => other.startFrame < end && startFrame < other.startFrame + other.frames).flatMap((other) => other.tracks);
  const cameras = up.filter((t) => t.place === 'camera');
  const views = Array.from({ length: end - startFrame }, (_, k) => cameraAt(cameras, startFrame + k, Infinity));
  const marked = up.filter((t) => t.place === 'front' && t.on === 'screen').flatMap((t) => t.boxes)
    .map(({ x, y, w, h }) => ({ name: 'words', x: x - 8, y: y - 8, w: w + 16, h: h + 16 }));
  const free = { face, him: clip.him, zones: [...zonesDuring(clip.zones, startFrame, end), ...marked], views, seed: seed >>> 4 };
  // a smaller slip when the full one finds no room
  const fitted = SHARES.reduce((found, share) => {
    if (found) return found;
    const size = stampSize(text, set.size * share);
    const at = placeStamp(size, turn, free);
    return at && { size, at };
  }, null);
  if (!fitted) return { refuse: NO_PLACE };
  const { size, at } = fitted;
  return {
    startFrame,
    frames: end - startFrame,
    tracks: [{
      place: 'stamp',
      at: contact - track.lead,
      frames: end - (contact - track.lead),
      text,
      box: { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h },
      turn,
      colour: set.colour,
      seed: seed % 100000,
    }],
    moments: 1,
  };
}
