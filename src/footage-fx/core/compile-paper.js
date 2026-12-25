// The printed effects: page close-up and marker line. Their boxes come from the app with the effect ($box.* of the recipe):
//   effect.page = { ref, width, height }              the page picture, when the effect is on a page
//   effect.box = { passage: box, words: [box] }       page px on a page, else px of the 1080 x 1920 picture
import { FPS } from './frames.js';
import { PAGE_RULES, isBox, pageLayout } from './page-layout.js';
import { coverProblem } from './rules.js';

const PICK_PAGE = 'Pick a page for this close-up.';
const PICK_WORDS = 'Pick the words to mark.';
const SHORT = 'This is too close to the end of the video for a page.';
const OFF_PICTURE = 'A marked word is outside the picture.';
const MANY = `Mark at most ${PAGE_RULES.wordsMost} words.`;
const BRIEF = 'The picture changes too soon after this word to mark it.';
const LEAST_MARK = 15; // frames a marker on the picture stays at least: less is a flash
const CUT_NEAR = 12; // frames: a page begins or ends on a cut this close instead of just beside it
const SHORTEST = 45; // frames: a passage cannot be read in less
const CENTRE = Object.freeze({ x: 540, y: 860 }); // where the passage lies
// The slip ends above this line: the app's lower captions (bottom 470 px up, two lines of 76 px) begin near y 1235.
const SLIP_BOTTOM = 1190;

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
      pose: { x: CENTRE.x, y: Math.min(CENTRE.y, SLIP_BOTTOM - reach), turn, tilt: track.lean * set.tilt, push: track.push * set.push },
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
  if (on === 'screen') {
    if (boxes.some((b) => b.x < 0 || b.y < 0 || b.x + b.w > 1080 || b.y + b.h > 1920)) return { refuse: OFF_PICTURE };
    const covered = coverProblem(boxes, { zones: clip.zones, him: clip.him });
    if (covered) return { refuse: covered };
  }
  const startFrame = Math.max(1, span.start - 1);
  // on a page the strokes last as long as the page (core/plan.js sets that); on the picture they end with the shot
  const next = on === 'screen' ? clip.cuts.filter((c) => c > span.start) : [];
  const end = Math.min(clip.frames, ...next, span.end + track.tail);
  if (on === 'screen' && end - startFrame < LEAST_MARK) return { refuse: BRIEF };
  return {
    startFrame,
    frames: end - startFrame,
    tracks: [{ place: 'front', on, ref: given.page?.ref, boxes: boxes.map((b) => ({ ...b })), words: span.words, step: set.step, stroke: set.stroke, colour: set.colour, seed: seed % 100000 }],
    moments: 1,
  };
}
