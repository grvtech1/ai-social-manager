// The picture shown for each script line on the Script screen. Real only where the app really has one: a captured page, a card
// drawn from the line's own words, a frame of his take. Everything else is a labelled sample (real: false). Paths from the
// database never leave here: a page is a /files url made by mediaUrl, a take is its id in /api/takes/:id/frame.
// Two queries at most for a whole script (pages, takes), a third only when a face line has no take of its own.
import { motionTexts } from '../content/package-schema.js';
import { TAKE_KIND } from '../content/takes-job.js';
import { parseJson } from '../core/util.js';
// Layering note: mediaUrl lives in the web layer (src/web/http.js) and is imported from there on purpose: it is the one place that
// makes a /files url, and the Storyboard screen uses the same function. Moving it out is a later, wider change.
import { mediaUrl } from '../web/http.js';

const STILLS = Object.freeze({ face: 'face.jpg', '3d': 'd3a.jpg', screen: 'scr.jpg', riso: 'riso.jpg', clip: 'clip.jpg' });
const CARD_WORDS = 6;
const CARD_MAX = 80;
const RECENT_TAKES = 20;

const frame = (kind, { url = null, text = null, real = false } = {}) => Object.freeze({ kind, url, text, real });
const NONE = frame('none');
const sample = (look) => (Object.hasOwn(STILLS, look) ? frame('sample', { url: `/v5/looks/${STILLS[look]}` }) : NONE);
const marks = (n) => Array.from({ length: n }, () => '?').join(',');
const round1 = (n) => Math.round(n * 10) / 10;

function cardText(scene) {
  const motion = scene.broll?.kind === 'motion' ? motionTexts(scene.broll.motion)[0] : null;
  const text = typeof motion === 'string' && motion.trim() ? motion : String(scene.narration ?? '').split(/\s+/).filter(Boolean).slice(0, CARD_WORDS).join(' ');
  return [...text].slice(0, CARD_MAX).join('');
}

/** { id -> seconds } of the measured takes among `ids` (a take is measured when it was transcribed: only then it has stills). */
function measuredTakes(db, ids) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = db.all(`SELECT id, meta_json FROM assets WHERE kind = ? AND id IN (${marks(unique.length)})`, TAKE_KIND, ...unique);
  return new Map(rows.map((r) => [r.id, parseJson(r.meta_json, {}).takeLook?.seconds]).filter(([, s]) => s > 0));
}

/** His newest measured take: { id, seconds } or null (the same face on every video, so any recent take shows him). */
function newestTake(db) {
  for (const r of db.all('SELECT id, meta_json FROM assets WHERE kind = ? ORDER BY created_at DESC LIMIT ?', TAKE_KIND, RECENT_TAKES)) {
    const seconds = parseJson(r.meta_json, {}).takeLook?.seconds;
    if (seconds > 0) return { id: r.id, seconds };
  }
  return null;
}

const takeFrame = (id, t) => frame('take', { url: `/api/takes/${encodeURIComponent(id)}/frame?t=${t}`, real: true });

/**
 * -> Map lineId -> frame, one for each scene. `looks` = Map lineId -> look key (or null: no look yet); `takePlan` = the
 * package's take plan or null; `dataDir` = the folder /files serves.
 */
export function lineFrames({ db, dataDir, scenes, looks, takePlan = null }) {
  const lookOf = (scene) => looks.get(scene.id) ?? null;
  const pageIds = scenes.filter((s) => lookOf(s) === 'screen' && s.broll?.kind === 'page' && typeof s.broll.assetId === 'string').map((s) => s.broll.assetId);
  const pages = new Map();
  if (pageIds.length) {
    const unique = [...new Set(pageIds)];
    for (const r of db.all(`SELECT id, path FROM assets WHERE kind = 'page_still' AND id IN (${marks(unique.length)})`, ...unique)) pages.set(r.id, mediaUrl(dataDir, r.path));
  }
  const pointOf = new Map((takePlan?.points ?? []).map((p) => [p.sceneId, p]));
  const faceScenes = scenes.filter((s) => lookOf(s) === 'face');
  const takes = measuredTakes(db, faceScenes.map((s) => pointOf.get(s.id)?.takeId).filter(Boolean));
  let newest; // looked up once, and only when a face line needs it
  const fallback = () => {
    if (newest === undefined) newest = newestTake(db);
    if (!newest) return sample('face');
    return takeFrame(newest.id, newest.seconds > 1.1 ? 1 : 0);
  };

  const out = new Map();
  for (const scene of scenes) {
    const look = lookOf(scene);
    let shown;
    if (look === 'screen') {
      const url = scene.broll?.kind === 'page' ? pages.get(scene.broll.assetId) : null;
      shown = url ? frame('page', { url, real: true }) : sample('screen');
    } else if (look === 'text') {
      shown = frame('card', { text: cardText(scene), real: true });
    } else if (look === 'face') {
      const point = pointOf.get(scene.id);
      const seconds = point?.takeId ? takes.get(point.takeId) : undefined;
      shown = seconds ? takeFrame(point.takeId, round1(Math.max(0, Math.min(point.start, seconds - 0.1)))) : fallback();
    } else {
      shown = sample(look);
    }
    out.set(scene.id, shown);
  }
  return out;
}
