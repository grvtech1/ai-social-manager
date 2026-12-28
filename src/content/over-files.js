// What the Edit screen needs to put one of his files over his words: the files that can stand there, those this video shows
// already, whether the chosen words are free, and where a file lies in this video. Only read, and made for a screen: never a
// path on disk.
import { parseJson } from '../core/util.js';
import { PRINT_ROOM } from '../media/above-him.js';
import { styleOfSettings, withCardStyle } from '../media/card-style.js';
import { faceState } from './his-face.js';
import { placing } from '../media/his-place.js';
import { halfOf } from '../media/over-captions.js';
import { insertCardBox } from '../media/insert-overlay.js';
import { screenSourcePath } from '../media/screen-analyze.js';
import { savedTranscript } from '../media/transcript.js';
import { getEditorDraft } from './edit-drafts.js';
import { isMoving, OVER_KINDS, overAssetIds } from './edit-inserts.js';
import { withoutEmptyPoints } from './empty-points.js';
import { cursorOf, matcher, metaOf, olderThan } from './files-list.js';
import { isAiFile, labelOf } from './line-facts.js';
import { fileHere, PLACE_WORDS, placeReader } from './over-words.js';
import { currentVersion } from './store.js';

export const OVER_PAGE = 18;
const KINDS = [...OVER_KINDS.clip, ...OVER_KINDS.picture];
const NO_ROOM = 'There is not enough space above your head in this video for a print.';
const COLUMNS = 'id, kind, path, original_name, attribution, origin, created_at, octet_length(meta_json) AS meta_size';

/** What plays or stands in the video for this file (a recording's copy with its private parts hidden), as an address; or why it cannot. */
function addressOf(db, settings, row, url) {
  if (!fileHere(row.path)) return { url: null, why: 'This file is gone from this computer. Choose another one, or bring it in again.' };
  if (row.kind !== 'screen_recording') return { url: url(row.path) };
  try {
    return { url: url(screenSourcePath(db.get('SELECT * FROM assets WHERE id = ?', row.id), settings)) };
  } catch (err) {
    return { url: null, why: `${err.message} ${err.hint ?? ''}`.trim() };
  }
}

const itemOf = (db, settings, row, url) => ({
  id: row.id,
  kind: row.kind,
  name: row.original_name ?? '',
  addedAt: row.created_at,
  moving: isMoving(row.kind),
  seconds: isMoving(row.kind) ? metaOf(db, row).seconds : null,
  ai: isAiFile(row),
  label: labelOf(row), // what the video writes on it
  ...addressOf(db, settings, row, url),
});

/** A page of the files of this video and of the library, newest first: { files, next }. Those that are gone are for Your files to say. */
function filesFor(db, contentId, { q, after }, item) {
  const found = db.all(
    `SELECT ${COLUMNS} FROM assets WHERE kind IN (${KINDS.map(() => '?').join(',')}) AND (content_id IS NULL OR content_id = ?) ORDER BY created_at DESC, id DESC`,
    ...KINDS, contentId,
  ).filter(olderThan(after)).filter(matcher(db, q));
  const shown = [];
  for (const row of found) {
    if (shown.length > OVER_PAGE) break;
    if (fileHere(row.path)) shown.push(row);
  }
  const page = shown.slice(0, OVER_PAGE);
  return { files: page.map(item), next: shown.length > page.length ? cursorOf(page.at(-1)) : null };
}

/**
 * Where a file lies in this video (px of 1080x1920), as render.js puts it: { lay, room }. lay, for the player and the small pictures: what decides where a file above him ends (over.shape.js seamFor), the space
 * above his head for a print (`zone`), and how far his picture comes down for one (`shift`). room: false when a print would lie on his hair all the same.
 */
function layOf(db, settings, contentId, pkg) {
  const at = (print) => placing({ db, settings, version: currentVersion(db, contentId), pkg, print }).at();
  const [his, now] = [at(true), at()]; // his place with a print, and the one he has: under a file he stands in that one
  const { left, top: safeTop } = settings.production.safeArea;
  const zone = insertCardBox({ safeTop, headTopY: his.hairAt, least: PRINT_ROOM });
  const lay = {
    half: { ...halfOf(settings, now), shift: now.shift, measured: now.measured },
    corner: { x: left, y: safeTop + 24 }, // where a file that fills the picture says it is made by AI (render.js)
    ink: styleOfSettings(withCardStyle(settings, pkg)).ink, // the colour of that label (split.js labelTagPng)
    faceY: his.faceY,
    shift: his.shift,
    hairAt: his.hairAt,
    measured: his.measured,
    zone,
  };
  return { lay, room: zone.y + zone.h < his.hairAt };
}

/** What stands at words `fromWord` to `toWord` of a take already, in words; null when they are free (or no words of it: the command says that). */
function takenAt(db, settings, contentId, pkg, { takeId, fromWord, toWord }) {
  const take = takeId ? db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, contentId) : null;
  const words = take ? savedTranscript({ ...take, meta: parseJson(take.meta_json, {}) })?.words ?? [] : [];
  if (!words[fromWord] || !words[toWord]) return null;
  return PLACE_WORDS[placeReader({ db, settings, pkg })({ takeId, from: words[fromWord].start, to: words[toWord].end })] ?? null;
}

/**
 * { taken, places: [{ key, why? }], lay, used, files, next } for GET /api/content/:id/editor/over. `words`: { takeId, fromWord,
 * toWord } or none; `url(file)` its address. A file: { id, kind, name, addedAt, moving, seconds, ai, label, url, why? }.
 */
export function overChoices(db, settings, contentId, { words = {}, q = '', after = '' }, url) {
  const pkg = withoutEmptyPoints(getEditorDraft(db, contentId).project.package);
  const item = (row) => itemOf(db, settings, row, url);
  const { lay, room } = layOf(db, settings, contentId, pkg);
  // `say`: the panel tells him why, for the app or he can change it
  const print = { key: 'print', ...(!lay.measured ? { why: faceState(db, contentId, pkg).why, say: true } : room ? {} : { why: NO_ROOM }) };
  return {
    taken: takenAt(db, settings, contentId, pkg, words),
    places: [{ key: 'full' }, { key: 'above' }, print],
    lay,
    used: overAssetIds(pkg).map((id) => db.get(`SELECT ${COLUMNS} FROM assets WHERE id = ?`, id)).filter(Boolean).map(item),
    ...filesFor(db, contentId, { q, after }, item),
  };
}
