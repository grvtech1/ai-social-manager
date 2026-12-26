// "Have I shown this before?" for one video: the last posted videos are read, compared (src/qc/seen.js) and each finding gets
// the state of its two small pictures (seen-pictures.js). Data only; nothing is stored and nothing is changed.
import { parseJson } from '../core/util.js';
import { SEEN, markOf, compare } from '../qc/seen.js';
import { getItem } from './store.js';
import { pictureSlot, makePictures } from './seen-pictures.js';

// Queued to go out on their own. Cancelled, failed, missed, held and private uploads are not "shown to people".
const QUEUED = Object.freeze(['scheduled', 'uploading', 'processing_remote', 'scheduled_remote']);

/** One video's posts (oldest publish first) read into what is compared: the version that went out, else the one queued. */
function rowOf({ id, title, currentId }, posts) {
  const out = posts.filter((p) => p.state === 'published' && p.published_at);
  if (out.length) {
    return { id, title, currentId, versionId: out.at(-1).version_id, date: out[0].published_at, added: out[0].mode === 'manual', waiting: false };
  }
  const queued = posts.filter((p) => QUEUED.includes(p.state));
  return queued.length ? { id, title, currentId, versionId: queued.at(-1).version_id, date: null, added: false, waiting: true, due: queued.at(-1).scheduled_at ?? '' } : null;
}

const newestFirst = (a, b) => Number(b.waiting) - Number(a.waiting) || String(b.waiting ? b.due : b.date).localeCompare(String(a.waiting ? a.due : a.date));

/**
 * The videos `contentId` is compared with, at most SEEN.videos: those waiting to be posted, then the newest posted (each once,
 * dated by the day it first went out). Never itself; sample videos only meet samples.
 */
export function comparedVideos(db, contentId) {
  const item = getItem(db, contentId);
  const posts = db.all(
    `SELECT p.content_id AS id, c.title AS title, c.current_version_id AS currentId, p.state, p.mode, p.version_id, p.published_at, p.scheduled_at
     FROM posts p JOIN content_items c ON c.id = p.content_id
     WHERE p.state IN ('published', ${QUEUED.map(() => '?').join(', ')}) AND c.id != ? AND c.sample = ?
     ORDER BY p.published_at, p.scheduled_at, p.rowid`, ...QUEUED, item.id, item.sample);
  const byVideo = posts.reduce((map, p) => map.set(p.id, [...(map.get(p.id) ?? []), p]), new Map());
  return [...byVideo.values()].map((mine) => rowOf(mine[0], mine)).filter(Boolean).sort(newestFirst).slice(0, SEEN.videos);
}

const packageOf = (db, versionId) => parseJson(db.get('SELECT package_json FROM content_versions WHERE id = ?', versionId ?? '')?.package_json, null);

const renderOf = (db, versionId) => db.get("SELECT * FROM renders WHERE version_id = ? AND status IN ('succeeded', 'pruned') ORDER BY created_at DESC, rowid DESC LIMIT 1", versionId ?? '') ?? null;

/** One video read into its mark and its render. null: its package cannot be read. */
function readVideo(db, { id, title, date, versionId }) {
  try {
    const render = renderOf(db, versionId);
    const timings = render ? parseJson(render.timings_json, {}) ?? {} : null;
    const fileKey = (assetId) => db.get('SELECT sha256 FROM assets WHERE id = ?', assetId)?.sha256 || `id:${assetId}`;
    const mark = markOf({ contentId: id, title, date, pkg: packageOf(db, versionId), timings, fileKey });
    return mark ? { mark, render, imported: Boolean(timings?.imported) } : null;
  } catch {
    return null; // a package of an old or unknown shape: it is counted as unread, never an error for the whole answer
  }
}

/** Would Post now play another video than the one that went out? (Post plays the current version.) */
const changedSince = (db, row, render) => !row.waiting && row.versionId !== row.currentId && (!render || renderOf(db, row.currentId)?.video_path !== render.video_path);

/** The comparison, without making any picture. `jobs` are the pictures its findings still miss. */
function compareVideo(db, contentId, failed) {
  const item = getItem(db, contentId);
  const mine = readVideo(db, { id: item.id, title: item.title, date: null, versionId: item.current_version_id });
  const rows = comparedVideos(db, contentId);
  const read = rows.map((row) => {
    const video = readVideo(db, row);
    return video ? { ...video, row } : null;
  });
  const olders = read.filter(Boolean);
  const byId = new Map(olders.map((v) => [v.mark.contentId, v]));
  if (mine) byId.set(item.id, mine);
  const found = mine ? compare(mine.mark, olders.map((v) => v.mark)) : { findings: [], moreRepeats: 0, usual: [] };
  const jobs = [];
  const withPicture = ({ shot, ...side }, id) => {
    const slot = pictureSlot(byId.get(id)?.render, shot, failed);
    if (slot.make) jobs.push(slot.make);
    return { ...side, picture: slot.picture };
  };
  const olderSide = (side) => {
    const { row, render } = byId.get(side.contentId);
    return { ...withPicture(side, side.contentId), waiting: Boolean(row?.waiting), added: Boolean(row?.added), changed: row ? changedSince(db, row, render) : false };
  };
  const findings = found.findings.map((f) => ({ ...f, here: withPicture(f.here, item.id), there: olderSide(f.there) }));
  return {
    answer: {
      compared: olders.length,
      waiting: olders.filter((v) => v.row.waiting).length,
      unread: read.length - olders.length,
      comparable: Boolean(mine && (mine.mark.words.length || mine.mark.screen || mine.mark.cards.length)),
      noWords: !mine?.mark.words.length,
      makeFirst: !mine?.render,
      madeAt: mine?.render?.created_at ?? null,
      drawings: Boolean(mine?.imported) || olders.some((v) => v.imported),
      usual: found.usual,
      moreRepeats: found.moreRepeats,
      findings,
    },
    jobs,
  };
}

export const seenBefore = (db, contentId) => compareVideo(db, contentId).answer;

/** The same answer with the missing pictures made first (each one once; a later ask finds them kept). */
export async function seenWithPictures(db, contentId, options = {}) {
  const failed = await makePictures(compareVideo(db, contentId).jobs, options);
  return compareVideo(db, contentId, failed).answer;
}
