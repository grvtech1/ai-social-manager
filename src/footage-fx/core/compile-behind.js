// The effects that put something behind him: a word or a page on his wall, and the photo print. Each needs a cut-out of
// him, which the render makes; here only where and when it all happens is planned. Frames are frames of the video.
import { cameraAt } from '../blocks/camera.js';
import { FPS } from './frames.js';
import { pageLayout } from './page-layout.js';
import { changes, zonesDuring } from './rules.js';
import { ON_WALL, laySheet, layWords } from './wall-layout.js';

const NO_OUTLINE = 'Your outline could not be measured in this video, so nothing can be put behind you.';
const PICK_PAGE = 'Pick a page for your wall.';
const PICK_PASSAGE = 'Mark the words on the page first.';
const HASTY = 'The picture changes too soon after this word for something on your wall.';
const NO_STOP = 'The picture changes too soon after this word to stop it.';
const LAST = 'This is too close to the end of the video to stop the picture.';
const AT_ONCE = 6; // a word said this early is already up on the first frame: the hook is readable at once
const LEAST = 30; // frames something on the wall stays at least

/** The views the camera effects of `around` give while this is up, each different one once. */
function viewsOf(around, from, end) {
  const layers = (around ?? []).filter((o) => o.startFrame < end && from < o.startFrame + o.frames).flatMap((o) => o.tracks.filter((t) => t.place === 'camera'));
  const views = Array.from({ length: end - from }, (_, k) => cameraAt(layers, from + k, Infinity));
  return [...new Map(views.map((v) => [v.map((n) => n.toFixed(3)).join(), v])).values()];
}

/** A page on the wall: the passage set to be read, and where its sheet lies. */
function sheetOf({ given, set, room, standing, seed, swing }) {
  const layout = pageLayout({ page: given.page, passage: given.box.passage, words: given.box.words, rules: ON_WALL });
  if (layout.refuse) return layout;
  const laid = laySheet({ layout, width: set.size, ...room });
  if (laid.refuse) return laid;
  const printed = { sheet: layout.sheet, tiles: layout.tiles };
  return { ref: given.page.ref, passage: given.box.passage, printed, sheet: laid.sheet, scale: laid.scale, turn: (seed & 1 ? 1 : -1) * 0.012, swing: standing ? 0 : (seed & 2 ? 1 : -1) * swing };
}

/** A word on the wall: its letters, and the frame each of its words comes up on. */
function wordsOf({ set, room, span, startFrame, standing }) {
  const laid = layWords({ text: set.word, size: set.size, ...room });
  if (laid.refuse) return laid;
  const spoken = (k) => span.words[k]?.start ?? span.words[0].start + 6 * k; // each word comes up as he says it
  return { letters: laid.letters, colour: set.colour, feel: set.feel, ups: [0, 1].map((k) => (standing ? 0 : Math.max(startFrame, spoken(k)))) };
}

/** When a thing on the wall is up: { startFrame, end, standing } or { refuse }. */
function timeUp({ track, span, clip }) {
  const marks = changes(clip);
  const standing = span.start <= AT_ONCE && !marks.some((f) => f > 0 && f <= span.start);
  const startFrame = standing ? 0 : Math.max(1, span.start - track.lead, ...marks.filter((f) => f <= span.start));
  const next = Math.min(clip.frames, ...marks.filter((f) => f > Math.max(startFrame, standing ? span.start : startFrame)));
  const end = Math.min(next, Math.max(span.end + track.tail, startFrame + track.least));
  return end - startFrame < LEAST ? { refuse: HASTY } : { startFrame, end, standing };
}

// His outline as the video measured it. The Edit screen has none until it asks for one picture's: given.outline is that,
// or a stand with nobody in it, so the thing can be laid out. Nothing is drawn without his picture either.
const outlineOf = (clip, given) => given.outline ?? clip.him?.boxes;

export function wall({ track, set, span, clip, seed, given }) {
  const outline = outlineOf(clip, given);
  if (!outline?.length) return { refuse: NO_OUTLINE };
  if (track.shape === 'sheet' && !(given.page?.ref && given.page.width > 0)) return { refuse: PICK_PAGE };
  if (track.shape === 'sheet' && !given.box?.words?.length) return { refuse: PICK_PASSAGE };
  const up = timeUp({ track, span, clip });
  if (up.refuse) return up;
  const { startFrame, end, standing } = up;
  const room = { place: set.place, outline, zones: zonesDuring(clip.zones, startFrame, end), views: viewsOf(given.around, startFrame, end) };
  const thing = track.shape === 'sheet'
    ? sheetOf({ given, set, room, standing, seed, swing: track.swing })
    : wordsOf({ set, room, span, startFrame, standing });
  if (thing.refuse) return thing;
  const behind = { place: 'wall', kind: track.shape, at: startFrame, until: end, standing, outline, seed: seed % 100000, ...thing };
  return { startFrame, frames: end - startFrame, standing, tracks: [behind], moments: 1 };
}

export function print({ track, set, span, clip, seed, given }) {
  const outline = outlineOf(clip, given);
  if (!outline?.length) return { refuse: NO_OUTLINE };
  const marks = changes(clip);
  const at = Math.max(1, span.stress);
  const end = at + Math.round(set.hold * FPS);
  const startFrame = Math.max(1, at - track.lead, ...marks.filter((f) => f <= at));
  if (end >= clip.frames) return { refuse: LAST };
  if (marks.some((f) => f > startFrame && f <= end)) return { refuse: NO_STOP };
  const stop = { place: 'print', at, until: end, among: [startFrame, at], edge: set.edge, light: set.light, outline, seed: seed % 100000 };
  return { startFrame, frames: end - startFrame, tracks: [stop], moments: 1 };
}
