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
import { isAiFile } from '../content/line-facts.js';
import { latestRender } from '../content/store.js';
import { insertSpans } from '../edit/insert-spans.js';
import { cardsAllowed, clipGeometry, outsideSplit } from './insert-overlay.js';
import { encodeOver } from './over-piece.js';

const FPS = 30;
const EPS = 1e-6;
// Change this when a piece looks different or lies on other frames: a render made before is then made again.
export const OVER_DRAW_VERSION = 1;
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

/** The first kept sentence an insert stands on, in his words; '' when none of them is kept. */
export const sentenceOf = (pkg, insert) => (pkg.takePlan?.lines ?? [])
  .find((l) => l.status === 'kept' && l.takeId === insert.takeId && l.start < insert.to - EPS && l.end > insert.from + EPS)?.text ?? '';

/** Stops a render whose file is gone, before any work: the video is never made with a hole. */
export function assertFilesHere(pkg, rows) {
  const gone = fileInserts(pkg).find((insert) => !fs.existsSync(rows.get(insert.file.assetId)?.path ?? ''));
  if (!gone) return;
  const name = rows.get(gone.file.assetId)?.original_name;
  throw conflict(`The file over "${sentenceOf(pkg, gone)}" is gone from this computer${name ? ` (${name})` : ''}`, 'Edit → these words → choose another clip or picture, or take it off.');
}

/** A span that begins with the first kept word after a cut, or ends with the last one before it, reaches the cut itself. */
function toTheCut({ segments, shifts }, insert, { startFrame, endFrame }) {
  const shift = shifts?.[insert.takeId] ?? 0;
  const first = segments.find((s) => startFrame >= s.f0 && startFrame < s.f1);
  const last = segments.find((s) => endFrame > s.f0 && endFrame <= s.f1);
  const arrives = first && insert.from + shift <= first.wordsIn + EPS && startFrame - first.f0 <= CUT_PAUSE;
  const leaves = last && insert.to + shift >= last.wordsOut - EPS && last.f1 - endFrame <= CUT_PAUSE;
  return { from: arrives ? first.f0 : startFrame, to: leaves ? last.f1 : endFrame };
}

/**
 * The frames each file covers: { runs: [{ insert, from, to, skip }], left: [{ insert, why }] }. Whole frames of the video,
 * [from, to): those of the chosen words that are left after cuts and speed (insertSpans), outside `windows` ([from, to) where
 * another picture stands). Several runs only when another part stands between the words. `skip`: how many frames of the file
 * have played by then, so that it goes on and never jumps back. `why`: 'no-geometry' (the clip does not keep its cuts),
 * 'all-cut' (no word is left) or 'covered'.
 */
export function overRuns(geometry, inserts, windows = []) {
  if (!geometry) return { runs: [], left: inserts.map((insert) => ({ insert, why: 'no-geometry' })) };
  const spans = insertSpans(geometry, inserts);
  const made = inserts.map((insert) => {
    const mine = spans.filter((s) => s.key === `${insert.takeId}:${insert.fromWord}`);
    if (mine[0]?.dropped) return { runs: [], left: [{ insert, why: 'all-cut' }] };
    const { runs } = mine.map((s) => toTheCut(geometry, insert, s)).reduce(({ runs: before, played }, { from, to }) => ({
      runs: [...before, ...outsideSplit(from, to, windows).map(([a, b]) => ({ insert, from: a, to: b, skip: played + a - from }))],
      played: played + to - from,
    }), { runs: [], played: 0 });
    return { runs, left: runs.length ? [] : [{ insert, why: 'covered' }] };
  });
  return { runs: made.flatMap((m) => m.runs), left: made.flatMap((m) => m.left) };
}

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
 * The pieces of `runs`, made one after another: { overlays, drawn, files } (files: the rows of those drawn, once each).
 * `rows`: overRows; `screens`: the clean copies of his screen recordings (screen-render.js), which is what plays;
 * `talk`: { above, print, half, zone }, his picture for the two places in which he stays, and where they lie (over-piece.js);
 * `stage`, `alone`: the render's own (a kept piece is copied, not made again).
 * An overlay starts a quarter of a frame after its first frame: composeFace counts frames down from the rounded second.
 */
export async function drawOverWords({ runs, rows, screens = new Map(), dir, talk, tag, stage, alone }) {
  const pieces = [];
  for (const [n, { insert, from, to, skip }] of runs.entries()) {
    const row = rows.get(insert.file.assetId);
    const { place, start } = insert.file;
    const file = screens.get(row.id)?.path ?? row.path;
    const moving = isMoving(row.kind);
    const made = isAiFile(row); // it is shown whole, with its label
    const opts = {
      dir, file, moving, whole: made, place, frames: to - from, tag: made ? tag() : null,
      ...(moving ? { from: r3(start + skip / FPS) } : {}),
      ...(place === 'full' ? {} : { him: talk[place], half: talk.half, zone: talk.zone, at: from }),
    };
    const out = `over_${n}.mp4`;
    const piece = await alone(() => stage('picture over his words', opts, encodeOver, out, { out }));
    const at = (from + 0.25) / FPS;
    pieces.push({
      overlay: { file: path.resolve(piece), x: 0, y: 0, start: at, end: at + (to - from) / FPS, fadeIn: false, video: true, ...(moving ? {} : { still: true }) },
      drawn: { takeId: insert.takeId, fromWord: insert.fromWord, toWord: insert.toWord, assetId: row.id, start, place, at: r3(from / FPS), seconds: r3((to - from) / FPS) },
    });
  }
  return { overlays: pieces.map((p) => p.overlay), drawn: pieces.map((p) => p.drawn), files: [...new Set(runs.map((r) => r.insert.file.assetId))].map((id) => rows.get(id)) };
}
