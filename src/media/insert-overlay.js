// Editor inserts drawn into the master (B1 / S3): a text card over a run of his words, in the pop-up zone above his head.
// Everything here runs only when `production.editorCards` is on AND the version may still change (cardsAllowed); with the
// switch off nothing in this file is reached, so a render's settings, fingerprint and log are exactly as before.
// - insertDrawState: the ONE decision, and what the fingerprint holds for it ({ v, geometry }, or null: no key).
// - insertCards: where each insert lands on the clip actually drawn (src/edit/insert-spans.js, from the cut geometry the clip
//   keeps) and its card as overlays for the compose step, one per run of adjacent pieces.
// An insert is never guessed: a clip without cut geometry, or an insert with no word left, draws nothing and says so.
import fs from 'node:fs';
import path from 'node:path';
import { faceFrame, floatingCardSvg, sceneSvg, svgToPngAsync } from './slides.js';
import { LOCKED_STATES } from './locked-states.js';
import { getItem } from '../content/store.js';
import { insertSpans } from '../edit/insert-spans.js';
import { insertNumber } from '../content/edit-words.js';
import { parseJson } from '../core/util.js';

const FPS = 30;
// Change this when what a card shows or where it is drawn changes: a render made before is then made again.
export const INSERT_DRAW_VERSION = 1;
// The flat colour of the trace's card (test/insert-trace-fixture.js CARD_COLOR is the same): a light paper tone, never dark.
export const INSERT_CARD_COLOR = Object.freeze([245, 239, 224]);
// Test seam (the trace sets it): with ASM_TEST_INSERT_CARD_SOLID=1 the card is this flat colour in its box; the only place that reads it.
export const solidTestCard = (env = process.env) => (env.ASM_TEST_INSERT_CARD_SOLID === '1' ? INSERT_CARD_COLOR : null);

/** Between his hair and what stands above it. */
export const HAIR_GAP = 30;

/** The pop-up zone of a face-first frame (the pop-ups use it too): from `safeTop + 40` down to 30 px above his head, never lower than `least`. */
export function insertCardBox({ safeTop, headTopY, least = 200 }) {
  const y = safeTop + 40;
  return { x: 72, y, w: 1080 - 144, h: Math.max(least, headTopY - HAIR_GAP - y) };
}

/**
 * True when a card may be drawn into this version: the video is not approved, scheduled, uploading or published, no
 * approval of this version stands (not revoked), and no post of it exists that is not cancelled. An approved video is
 * never changed: its new cards wait for a new version.
 */
export function cardsAllowed(db, version) {
  if (LOCKED_STATES.has(getItem(db, version.content_id).state)) return false;
  if (db.get("SELECT 1 AS yes FROM approvals WHERE version_id = ? AND decision = 'approved' AND revoked_at IS NULL", version.id)) return false;
  return !db.get("SELECT 1 AS yes FROM posts WHERE version_id = ? AND state != 'cancelled'", version.id);
}

/** The inserts of a package that are drawn today: the text look with its text (3D, Real screen and Paper wait for their engines). */
const isDrawable = (i) => i.look === 'text' && String(i.text ?? '').trim() !== '';
export const drawableInserts = (pkg) => (pkg?.editSettings?.inserts ?? []).filter(isDrawable);

/** The cut geometry a clip keeps ({ segments, speed, shifts }), or null for a clip made before (or without the shifts). */
export function clipGeometry(clip) {
  const joined = parseJson(clip?.meta_json, {})?.joinedFrom;
  const ok = Array.isArray(joined?.segments) && joined.segments.length > 0 && joined.shifts && typeof joined.shifts === 'object'
    && joined.segments.every((s) => Number.isFinite(s.f0) && Number.isFinite(s.wordsIn));
  return ok ? { segments: joined.segments, speed: joined.speed ?? 1, shifts: joined.shifts } : null;
}

/**
 * Whether this render draws cards, and the key it adds to its fingerprint: null (switch off, nothing drawable, or the
 * version may not change: no key), else { v: INSERT_DRAW_VERSION, geometry } where geometry says whether the clip drawn
 * (`clip`: a section's window clip, else the video's own camera clip) carries cut geometry. Reads nothing with the switch off.
 */
export function insertDrawState({ db, settings, version, pkg, clip = null }) {
  if (!settings.production.editorCards) return null;
  if (!drawableInserts(pkg).length || !cardsAllowed(db, version)) return null;
  const asset = clip ?? (pkg.presenter?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', pkg.presenter.assetId) : null);
  return { v: INSERT_DRAW_VERSION, geometry: clipGeometry(asset) !== null };
}

/** One line of the render log for an insert that is not drawn. `n` is the card's number as the Edit screen shows it: counted per take (insertNumber). */
const skipLine = (n, why) => `insert skipped: ${why} (Insert ${n})`;

/** The log lines of every insert of a package when none can be drawn (a split layout has no overlays to put a card on). */
export function skippedInserts(pkg, why) {
  const inserts = pkg?.editSettings?.inserts ?? [];
  return inserts.flatMap((insert) => (isDrawable(insert) ? [skipLine(insertNumber(inserts, insert), why)] : []));
}

/** The runs of the frames [from, to) that no split window covers; `windows` are [startFrame, endFrame] on the output clock. */
export function outsideSplit(from, to, windows) {
  return windows.reduce((runs, [w0, w1]) => runs.flatMap(([a, b]) => (w1 <= a || w0 >= b ? [[a, b]] : [[a, Math.min(b, w0)], [Math.max(a, w1), b]].filter(([x, y]) => y > x))), [[from, to]]);
}

/** The card as a picture: the pop-up's floating card with the insert's text, or (the trace) the box in one flat colour. */
function cardPicture({ text, box, settings, solid }) {
  if (solid) {
    const [r, g, b] = solid;
    return { pad: 0, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${box.w}" height="${box.h}"><rect width="${box.w}" height="${box.h}" fill="rgb(${r},${g},${b})"/></svg>` };
  }
  const frame = { ...faceFrame(settings), card: box, canvas: { w: box.w, h: box.h }, x: 46, w: box.w - 92, top: 34, bottom: box.h - 52, sourceY: box.h - 20 };
  return floatingCardSvg(sceneSvg({ visual: { type: 'title', headline: text }, settings, frame }).svg, box);
}

/**
 * The card overlays of a face-first render: { overlays, notes }. `pkg`: the package drawn (its editSettings.inserts);
 * `clip`: the clip actually drawn (an asset row); `box`: insertCardBox; `dir`: where the pictures go; `settings`: the
 * render's (card style resolved); `solid`: a colour for the flat trace card, else null. Each overlay is
 * { file, x, y, start, end, fadeIn: false }: it starts half a frame early (ms rounding in composeFace would otherwise
 * make it one frame late; never below 0) and lasts exactly its frames. `notes`: why an insert is not drawn (also sent to `log`).
 * `drawn`: the inserts that got an overlay ({ takeId, fromWord }, once each), for the render to record.
 * `splitWindows`: [startSec, endSec] on the output clock where a split picture covers the whole frame (the cold open, each
 * split point of a mixed video): a card is drawn only on the frames outside them; an insert left with none is skipped and not in `drawn`.
 * Log lines say "Insert n" as the Edit screen does (per take, insertNumber); `n` stays unique per insert for the picture files.
 */
export async function insertCards({ pkg, clip, box, dir, settings, solid = null, splitWindows = [], log = () => {} }) {
  const notes = [];
  const note = ({ shown }, why) => { notes.push(skipLine(shown, why)); log(notes.at(-1), null, 'warn'); };
  const all = pkg?.editSettings?.inserts ?? [];
  const inserts = all.map((insert, k) => ({ insert, n: k + 1, shown: insertNumber(all, insert) })).filter(({ insert }) => insert.look !== 'file'); // over-draw.js draws those
  const drawable = inserts.filter((entry) => {
    const { insert } = entry;
    if (insert.look !== 'text') note(entry, `the ${insert.look} look is not drawn yet`);
    else if (!String(insert.text ?? '').trim()) note(entry, 'it has no text');
    else return true;
    return false;
  });
  const geometry = clipGeometry(clip);
  const spans = geometry ? insertSpans(geometry, drawable.map((d) => d.insert)) : [];
  if (!geometry) for (const entry of drawable) note(entry, 'this clip has no cut geometry (it was made before cards were supported)');
  const byKey = new Map(drawable.map((d) => [`${d.insert.takeId}:${d.insert.fromWord}`, d]));
  const windows = splitWindows.map(([a, b]) => [Math.round(a * FPS), Math.round(b * FPS)]);
  const pictures = new Map();
  const overlays = [];
  const drawn = new Map();
  const covered = new Map();
  for (const span of spans) {
    const entry = byKey.get(span.key);
    const { insert, n } = entry;
    if (span.dropped) {
      if (!pictures.has(`dropped:${n}`)) { pictures.set(`dropped:${n}`, true); note(entry, span.dropped === 'no-piece' ? 'no word of it is left in the video' : 'this clip has no cut geometry (it was made before cards were supported)'); }
      continue;
    }
    const runs = outsideSplit(span.startFrame, span.endFrame, windows);
    if (!runs.length) { covered.set(span.key, entry); continue; }
    if (!pictures.has(n)) {
      const picture = cardPicture({ text: insert.text, box, settings, solid });
      const file = path.join(dir, `insert_${n}.png`);
      fs.writeFileSync(file, await svgToPngAsync(picture.svg));
      pictures.set(n, { file, pad: picture.pad });
    }
    const { file, pad } = pictures.get(n);
    // at: the second it first shows (the repeat check on Check); a later run of the same insert does not move it
    if (!drawn.has(span.key)) drawn.set(span.key, { takeId: insert.takeId, fromWord: insert.fromWord, at: Math.round((runs[0][0] / FPS) * 1000) / 1000 });
    for (const [from, to] of runs) {
      const start = Math.max(0, (from - 0.5) / FPS);
      overlays.push({ file, x: box.x - pad, y: box.y - pad, covers: { x: box.x, y: box.y, w: box.w, h: box.h }, start, end: start + (to - from) / FPS, fadeIn: false });
    }
  }
  for (const [key, entry] of covered) if (!drawn.has(key)) note(entry, 'split layout');
  return { overlays, notes, drawn: [...drawn.values()] };
}
