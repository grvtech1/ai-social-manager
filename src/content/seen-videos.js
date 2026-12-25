// "Have I shown this before?" for one video: the last posted videos are read, compared (src/qc/seen.js) and each finding gets
// the state of its two small pictures (seen-pictures.js). Data only; nothing is stored and nothing is changed.
import { parseJson } from '../core/util.js';
import { SEEN, markOf, compare } from '../qc/seen.js';
import { getItem } from './store.js';
import { pictureSlot, makePictures } from './seen-pictures.js';

/** The newest posted videos other than this one (each once, by the day it first went out). Sample videos only meet samples. */
const postedRows = (db, item) => db.all(
  `SELECT c.id AS id, c.title AS title, MIN(p.published_at) AS date FROM posts p JOIN content_items c ON c.id = p.content_id
   WHERE p.state = 'published' AND p.published_at IS NOT NULL AND c.id != ? AND c.sample = ?
   GROUP BY c.id ORDER BY date DESC LIMIT ?`, item.id, item.sample, SEEN.videos);

const postedVersion = (db, contentId) => db.get("SELECT version_id FROM posts WHERE content_id = ? AND state = 'published' ORDER BY published_at DESC, rowid DESC LIMIT 1", contentId)?.version_id;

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

/** The comparison, without making any picture. `jobs` are the pictures its findings still miss. */
function compareVideo(db, contentId, failed) {
  const item = getItem(db, contentId);
  const mine = readVideo(db, { id: item.id, title: item.title, date: null, versionId: item.current_version_id });
  const rows = postedRows(db, item);
  const read = rows.map((row) => readVideo(db, { ...row, versionId: postedVersion(db, row.id) }));
  const olders = read.filter(Boolean);
  const renders = new Map(olders.map((v) => [v.mark.contentId, v.render]));
  if (mine) renders.set(item.id, mine.render);
  const found = mine ? compare(mine.mark, olders.map((v) => v.mark)) : { findings: [], moreRepeats: 0 };
  const jobs = [];
  const withPicture = ({ shot, ...side }, id) => {
    const slot = pictureSlot(renders.get(id), shot, failed);
    if (slot.make) jobs.push(slot.make);
    return { ...side, picture: slot.picture };
  };
  const findings = found.findings.map((f) => ({ ...f, here: withPicture(f.here, item.id), there: withPicture(f.there, f.there.contentId) }));
  return {
    answer: {
      compared: olders.length,
      unread: read.length - olders.length,
      makeFirst: !mine?.render || !mine.mark.words.length,
      madeAt: mine?.render?.created_at ?? null,
      drawings: Boolean(mine?.imported) || olders.some((v) => v.imported),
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
