// His clip or picture over his words, in the finished video (an insert with the look `file`): whether this version draws them,
// on which frames, and their pieces for the compose step. A piece (over-piece.js) is a whole picture laid last over the talk
// with a plain cut in and out: the voice goes on, the clip's own sound is not heard, and what lies under it is hidden.
// Without such an insert nothing here is reached, and a render's fingerprint, stages and log are exactly as before.
import fs from 'node:fs';
import path from 'node:path';
import { conflict } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { fileInserts, isMoving, overAssetIds } from '../content/edit-inserts.js';
import { insertNumber } from '../content/edit-words.js';
import { isAiFile, labelOf } from '../content/line-facts.js';
import { latestRender } from '../content/store.js';
import { insertSpans } from '../edit/insert-spans.js';
import { cardsAllowed, clipGeometry, outsideSplit } from './insert-overlay.js';
import { encodeOver, shownSize } from './over-piece.js';
import { holdOf, seamFor, SLIDE, standsAs } from '../../public/v5/features/edit/over.shape.js';

const FPS = 30;
const EPS = 1e-6;
// Change this when a piece looks different or lies on other frames: a render made before is then made again.
// v2 (28 Dec): a picture too tall for the half above him goes down once at full width.
// v3 (28 Dec): above him it ends where his whole head and the caption have room (over.shape.js seamFor), and it comes in and goes in a third of a second.
// v4 (28 Dec): beside a very big head no second piece of his head stands.
export const OVER_DRAW_VERSION = 4;
/** The seconds at the start of the video that stay with him. */
export const OPENING_SECONDS = 1;
// The most frames of a cut's own pause that a picture may take, so that it arrives and leaves on the cut (cut.js: lead 0.03 s, tail up to 0.25 s).
const CUT_PAUSE = 9;

const rowOf = (db, id) => db.get('SELECT * FROM assets WHERE id = ?', id) ?? null;

/** The rows of his files over the words of this package, by id (null: the row is gone). */
export const overRows = (db, pkg) => new Map(overAssetIds(pkg).map((id) => [id, rowOf(db, id)]));

/**
 * What a render of this version draws of them, as the key it adds to its fingerprint: null (none: no key), else
 * { v, geometry, files: [{ sha, ai }] } in the order of the inserts. A version that may not change any more (cardsAllowed)
 * keeps the key its own finished video was made with, whatever happened since. `draft`: a section made from the draft, which
 * shows the draft; `clip`: that section's own clip.
 */
export function overState({ db, version, pkg, clip = null, draft = false }) {
  if (!fileInserts(pkg).length) return null;
  const finished = draft || cardsAllowed(db, version) ? null : latestRender(db, version.id);
  if (finished) return parseJson(finished.timings_json, {})?.overWords?.key ?? null;
  const talk = clip ?? (pkg.presenter?.assetId ? rowOf(db, pkg.presenter.assetId) : null);
  const files = [...overRows(db, pkg).values()].map((row) => ({ sha: row?.sha256 ?? null, ai: isAiFile(row) }));
  return { v: OVER_DRAW_VERSION, geometry: clipGeometry(talk) !== null, files };
}

/** The pieces of this file that finished video shows, from this second, at this place or where a print stands when his head is not measured, over these words. */
function drawnOf(render) {
  const drawn = parseJson(render?.timings_json, {})?.overWords?.drawn ?? [];
  return ({ takeId, fromWord, toWord, file }) => drawn.filter((d) => d.takeId === takeId && d.fromWord === fromWord && d.toWord === toWord
    && d.assetId === file.assetId && d.start === file.start && [file.place, standsAs(file.place, false)].includes(d.place));
}
/** secondsIn(render) -> (insert) -> how long that finished video shows it. */
export const secondsIn = (render) => { const of = drawnOf(render); return (insert) => of(insert).reduce((sum, d) => sum + d.seconds, 0); };
/** raisedIn(render) -> (insert) -> whether it stands above him there, though he hung it beside him. */
export const raisedIn = (render) => { const of = drawnOf(render); return (insert) => of(insert).some((d) => d.place !== insert.file.place); };
/** drawnIn(render) -> (insert) -> whether it shows it at all. */
export const drawnIn = (render) => { const seconds = secondsIn(render); return (insert) => seconds(insert) > 0; };

/** The first sentence an insert stands on, in his words, a kept one before one that is out; '' when there is none. */
export function sentenceOf(pkg, insert) {
  const under = (pkg.takePlan?.lines ?? []).filter((l) => l.takeId === insert.takeId && l.start < insert.to - EPS && l.end > insert.from + EPS);
  return (under.find((l) => l.status === 'kept') ?? under[0])?.text ?? '';
}

/** Stops a render whose file is gone, before any work: the video is never made with a hole. */
export function assertFilesHere(pkg, rows) {
  const gone = fileInserts(pkg).find((insert) => !fs.existsSync(rows.get(insert.file.assetId)?.path ?? ''));
  if (gone) throw unusable(pkg, rows, gone, 'is gone from this computer');
}

/** The same for a file that shows no picture: one with only sound, or one that is damaged. */
export async function assertFilesShow(pkg, rows) {
  for (const [id, row] of rows) {
    try {
      await shownSize(row.path, isMoving(row.kind));
    } catch (err) {
      if (!['media_failed', 'validation_failed'].includes(err.code) || err.outOfMemory) throw err; // this computer, not the file
      throw unusable(pkg, rows, fileInserts(pkg).find((insert) => insert.file.assetId === id), 'has no picture that can be shown');
    }
  }
}
function unusable(pkg, rows, insert, why) {
  const name = rows.get(insert.file.assetId)?.original_name;
  return conflict(`The file over "${sentenceOf(pkg, insert)}" ${why}${name ? ` (${name})` : ''}`, 'In Edit, press the file on these words: choose another clip or picture, or take it off.');
}

/** The parts of the clip with the frames of the video they fill, [at, until). (A part's own f0 and f1 are frames of the take's file.) */
const onVideo = (segments) => segments.reduce((all, part) => {
  const at = all.at(-1)?.until ?? 0;
  return [...all, { ...part, at, until: at + part.frames }];
}, []);

/** A span that begins with the first kept word after a cut, or ends with the last one before it, reaches the cut itself. */
function toTheCut({ segments, shifts }, insert, { startFrame, endFrame }) {
  const shift = shifts?.[insert.takeId] ?? 0;
  const parts = onVideo(segments);
  const first = parts.find((p) => startFrame >= p.at && startFrame < p.until);
  const last = parts.find((p) => endFrame > p.at && endFrame <= p.until);
  const arrives = first && insert.from + shift <= first.wordsIn + EPS && startFrame - first.at <= CUT_PAUSE;
  const leaves = last && insert.to + shift >= last.wordsOut - EPS && last.until - endFrame <= CUT_PAUSE;
  return { from: arrives ? first.at : startFrame, to: leaves ? last.until : endFrame };
}

/**
 * The frames each file covers: { runs: [{ insert, from, to, skip, of }], left: [{ insert, why }] }. Whole frames of the video,
 * [from, to): those of the chosen words that are left after cuts and speed (insertSpans), outside `windows` ([from, to) where
 * another picture stands). Several runs only when another part stands between the words. `skip`: how many frames of the file
 * have played by then, so that it goes on and never jumps back; `of`: how many its words last. `why`: 'no-geometry' (the clip does not keep its cuts),
 * 'all-cut' (no word is left) or 'covered'.
 */
export function overRuns(geometry, inserts, windows = []) {
  if (!geometry) return { runs: [], left: inserts.map((insert) => ({ insert, why: 'no-geometry' })) };
  const spans = insertSpans(geometry, inserts);
  const made = inserts.map((insert) => {
    const mine = spans.filter((s) => s.key === `${insert.takeId}:${insert.fromWord}`);
    if (mine[0]?.dropped) return { runs: [], left: [{ insert, why: 'all-cut' }] };
    const { runs, played: of } = mine.map((s) => toTheCut(geometry, insert, s)).reduce(({ runs: before, played }, { from, to }) => ({
      runs: [...before, ...outsideSplit(from, to, windows).map(([a, b]) => ({ insert, from: a, to: b, skip: played + a - from }))],
      played: played + to - from,
    }), { runs: [], played: 0 });
    return { runs: runs.map((r) => ({ ...r, of })), left: runs.length ? [] : [{ insert, why: 'covered' }] };
  });
  return { runs: made.flatMap((m) => m.runs), left: made.flatMap((m) => m.left) };
}

/** How long the words of an insert last in this clip, whatever else stands there. */
export const secondsOfWords = (clip, insert) => overRuns(clipGeometry(clip), [insert]).runs.reduce((sum, r) => sum + r.to - r.from, 0) / FPS;

/** How many frames of an insert's file have played when the video comes to frame `f0`, where a section of it starts; without `f0` all of them. */
export const playedBy = (geometry, insert, f0 = Infinity) => overRuns(geometry, [insert]).runs.reduce((sum, r) => sum + Math.max(0, Math.min(r.to, f0) - r.from), 0);

export const NO_RUNS = Object.freeze({ runs: [], left: [] });
const frameOf = (s) => Math.round(s * FPS);

/**
 * overRuns for the video a render is making: `clip` the talk's clip, `timings` its points, `overlays` the cards of the points,
 * `splitWindows` ([start, end] in seconds). His opening second, the split windows and the card at the end keep their place.
 * `openedAt`: the second of the video this render starts at (a section).
 */
export function planOver({ pkg, clip, timings, overlays, splitWindows, openedAt = 0, log = () => {} }) {
  const last = timings.at(-1);
  const endCard = last?.role === 'cta' ? overlays.filter((o) => o.start >= last.start - EPS).map((o) => frameOf(o.start)) : [];
  const taken = [
    [0, frameOf(OPENING_SECONDS - openedAt)],
    ...splitWindows.map(([a, b]) => [frameOf(a), frameOf(b)]),
    ...(endCard.length ? [[Math.min(...endCard), Infinity]] : []),
  ].filter(([a, b]) => b > a);
  const plan = overRuns(clipGeometry(clip), fileInserts(pkg), taken);
  for (const { insert, why } of plan.left) log(`a file over his words is left out: ${WHY[why]} (Insert ${insertNumber(pkg.editSettings.inserts, insert)})`, null, 'warn');
  return plan;
}

/** `times` (seconds) without those at which one of `spans` ([start, end) in seconds) hides the picture they belong to. */
export const quietUnder = (times, spans) => (spans.length ? times.filter((t) => !spans.some(([a, b]) => t >= a && t < b)) : times);

export const secondsOfRuns = (runs) => runs.map((r) => [r.from / FPS, r.to / FPS]);

const WHY = {
  'no-geometry': 'this clip has no cut geometry (it was joined before)',
  'all-cut': 'no word of it is left in the video',
  covered: 'another picture of the video already stands there',
};
const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * Whether the file of a run above him comes in and goes: not where another file touches it, at the ends of the video, or where the section shows only a part of it.
 * All of that is asked of the whole video, `around`: { startsAt, total, runs }, the frame this render starts at in it, its frames and its runs (editor-window-preview.js).
 * `rest`: how many frames of it come after a section that ends in its last ones.
 */
export function slideOf({ from, to, skip, of, insert }, { startsAt, total, runs }) {
  const before = insert.file.before ?? 0;
  const rest = Math.max(0, (insert.file.of ?? of) - before - of);
  const [first, end] = [from + startsAt, to + startsAt + rest];
  return {
    arrives: first > 0 && before + skip === 0 && !runs.some((r) => r.to === first),
    leaves: skip + to - from >= of && rest < SLIDE && end < total && !runs.some((r) => r.from === end),
    ...(rest ? { rest } : {}),
  };
}

/**
 * The pieces of `runs`, made one after another: { overlays, drawn, files, seams } (files: the rows of those drawn, once each; seams: [from, to, marginV, hold] in seconds
 * for the captions of those above him, over-captions.js seamCues).
 * `rows`: overRows; `screens`: the clean copies of his screen recordings (screen-render.js), which is what plays;
 * `talk`: { above, print, half, zone, around }, his picture for the two places in which he stays, where they lie (over-piece.js), and the whole video (slideOf);
 * `tag(label)`: the picture of these words on a file (line-facts.js labelOf) and its place on one that fills the video;
 * `stage`, `alone`: the render's own (a kept piece is copied, not made again).
 * An overlay starts a quarter of a frame after its first frame: composeFace counts frames down from the rounded second.
 */
export async function drawOverWords({ runs, rows, screens = new Map(), dir, talk, tag, stage, alone }) {
  const pieces = [];
  for (const [n, { insert, from, to, skip, of }] of runs.entries()) {
    const row = rows.get(insert.file.assetId);
    const { place, start } = insert.file;
    const file = screens.get(row.id)?.path ?? row.path;
    const moving = isMoving(row.kind);
    const made = isAiFile(row); // it is shown whole
    const label = labelOf(row);
    const opts = {
      dir, file, moving, whole: made, place, frames: to - from, tag: label ? tag(label) : null,
      // a section tells how much of the picture came before it, and how long all of it is (editor-window-preview.js goingOn)
      ...(moving ? { from: r3(start + skip / FPS) } : place === 'above' ? { since: (insert.file.before ?? 0) + skip, of: insert.file.of ?? of } : {}),
      ...(place === 'full' ? {} : { him: talk[place], half: talk.half, zone: talk.zone, at: from }),
    };
    if (place === 'above') Object.assign(opts, { slide: slideOf(runs[n], talk.around) });
    const seam = place === 'above' ? [from / FPS, to / FPS, 1920 - seamFor(talk.half, await shownSize(file, moving)).captionBottom, holdOf(to - from, opts.slide)] : null;
    const out = `over_${n}.mp4`;
    const piece = await alone(() => stage('picture over his words', opts, encodeOver, out, { out }));
    const at = (from + 0.25) / FPS;
    pieces.push({
      seam,
      overlay: { file: path.resolve(piece), x: 0, y: 0, start: at, end: at + (to - from) / FPS, fadeIn: false, video: true, ...(moving ? {} : { still: true }) },
      drawn: { takeId: insert.takeId, fromWord: insert.fromWord, toWord: insert.toWord, assetId: row.id, start, place, at: r3(from / FPS), seconds: r3((to - from) / FPS) },
    });
  }
  return { overlays: pieces.map((p) => p.overlay), drawn: pieces.map((p) => p.drawn), seams: pieces.map((p) => p.seam).filter(Boolean), files: [...new Set(runs.map((r) => r.insert.file.assetId))].map((id) => rows.get(id)) };
}
