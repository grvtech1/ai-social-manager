// The printed effects: page close-up, marker line and stamp. Boxes come from the app with the effect ($box.* of a recipe):
//   effect.page = { ref, width, height }              the page picture, when the effect is on a page
//   effect.box = { passage: box, words: [box] }       page px on a page, else px of the 1080 x 1920 picture
import { cameraAt } from '../blocks/camera.js';
import { ringBounds, ringOf } from '../blocks/circle.js';
import { onCard } from '../blocks/tilt.js';
import { FPS } from './frames.js';
import { PAGE_RULES, isBox, pageLayout } from './page-layout.js';
import { coverProblem, zonesDuring } from './rules.js';
import { keptClear, placeStamp, stampSize } from './stamp.js';
import { TAG, placeTag } from './tag.js';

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
const NO_TAG = 'There is no free place for a number tag here: it would cover you, the captions or what already hangs there.';
const HASTY_TAG = 'The picture changes too soon after this word for a number tag.';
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
  const asked = set.hold === 'words' ? Math.max(span.end + track.tail, startFrame + track.least) : startFrame + Math.round(set.hold * FPS);
  const until = given.until ?? 0; // a mark said late on the page: it stays until that one is drawn and read
  const wanted = Math.max(asked, until);
  const near = clip.cuts.filter((c) => c >= Math.max(startFrame + track.least - CUT_NEAR, until) && Math.abs(c - wanted) <= CUT_NEAR);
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
  // what will be inked: the words themselves, or the whole loop round them
  const inked = track.shape === 'circle' ? [ringBounds(ringOf(boxes, seed, on))] : boxes;
  if (on === 'screen' && inked.some((b) => b.x < 0 || b.y < 0 || b.x + b.w > 1080 || b.y + b.h > 1920)) return { refuse: OFF_PICTURE };
  // on the picture it may not begin in the shot before
  const startFrame = Math.max(1, span.start - 1, ...(on === 'screen' ? clip.cuts.filter((c) => c <= span.start) : []));
  // on a page the strokes last as long as the page (core/plan.js sets that); on the picture they end with the shot
  const next = on === 'screen' ? clip.cuts.filter((c) => c > startFrame) : [];
  const end = Math.min(clip.frames, ...next, Math.max(span.end + track.tail, startFrame + (track.least ?? 0)));
  if (on === 'screen' && end - startFrame < LEAST_MARK) return { refuse: BRIEF };
  const covered = on === 'screen' && coverProblem(inked, { zones: zonesDuring(clip.zones, startFrame, end), him: clip.him });
  if (covered) return { refuse: covered };
  return {
    startFrame,
    frames: end - startFrame,
    tracks: [{ place: 'front', shape: track.shape, until: end, on, ref: given.page?.ref, boxes: boxes.map((b) => ({ ...b })), words: span.words, step: set.step, stroke: set.stroke, colour: set.colour, seed: seed % 100000 }],
    moments: 1,
  };
}

/**
 * What is on screen with something that lies on the picture from startFrame to end: how the camera shows him, frame by
 * frame, and the places already taken by marked words, stamps and tags.
 */
function alongside(given, startFrame, end, { him, face }, hung = ['stamp', 'tag']) {
  const up = (given.around ?? []).filter((other) => other.startFrame < end && startFrame < other.startFrame + other.frames).flatMap((other) => other.tracks);
  const cameras = up.filter((t) => t.place === 'camera');
  const views = Array.from({ length: end - startFrame }, (_, k) => cameraAt(cameras, startFrame + k, Infinity));
  const marked = up.filter((t) => t.place === 'front' && t.on === 'screen').flatMap((t) => (t.shape === 'circle' ? [ringBounds(ringOf(t.boxes, t.seed, t.on))] : t.boxes));
  const pinned = up.filter((t) => hung.includes(t.place)).map((t) => t.box);
  const taken = [...marked, ...pinned].map(({ x, y, w, h }) => ({ name: 'words', x: x - 8, y: y - 8, w: w + 16, h: h + 16 }));
  // a card on the desk carries him elsewhere
  const carried = up.filter((t) => t.place === 'ground').flatMap((t) => keptClear({ face, him, views: [[1, 0, 0]] }).map((box) => ({ ...onCard(box, t.lean), name: 'him' })));
  return { views, taken: [...taken, ...carried], last: up.findLast((t) => t.place === 'tag')?.box };
}

export function tag({ track, set, span, clip, face, seed, given }) {
  const contact = span.stress;
  const startFrame = Math.max(1, contact - track.lead, ...clip.cuts.filter((c) => c <= span.start));
  const next = Math.min(clip.frames, ...clip.cuts.filter((c) => c > startFrame));
  const end = Math.min(next, Math.max(span.end + track.tail, startFrame + track.least));
  if (end - startFrame < LEAST_MARK) return { refuse: HASTY_TAG };
  const { views, taken, last } = alongside(given, startFrame, end, { him: clip.him, face });
  const turn = (seed & 1 ? 1 : -1) * track.lean * (0.4 + ((seed >>> 1) % 7) / 10);
  const at = placeTag({ face, him: clip.him, zones: [...zonesDuring(clip.zones, startFrame, end), ...taken], views, turn, seed: seed >>> 4, last });
  if (!at) return { refuse: NO_TAG };
  return {
    startFrame,
    frames: end - startFrame,
    tracks: [{
      place: 'tag',
      at: contact - track.lead,
      frames: end - (contact - track.lead),
      number: set.number,
      box: { x: at.x, y: at.y, ...TAG },
      room: at.room,
      turn,
      colour: set.colour,
      seed: seed % 4096,
    }],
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
  // two stamps are never up together (core/places.js), so only tags count as taken here
  const { views, taken } = alongside(given, startFrame, end, { him: clip.him, face }, ['tag']);
  const free = { face, him: clip.him, zones: [...zonesDuring(clip.zones, startFrame, end), ...taken], views, seed: seed >>> 4 };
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
