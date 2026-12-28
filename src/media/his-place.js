// His place in a video built round his face (place.rule.js), from what the app knows before anything is encoded: what the whole video plans above him and where
// his head is in his takes. The finished video, a quick look, one section of it and the player all ask here, so they all show him in the same place.
import { withHisTakes } from '../content/editor-source.js';
import { latestRender } from '../content/store.js';
import { parseJson } from '../core/util.js';
import { layoutAwareApprovedKey } from '../moves/index.js';
import { placeOf, withStamp } from '../../public/v5/features/edit/place.rule.js';
import { aboveHim } from './above-him.js';
import { cardsAllowed, drawableInserts, insertDrawState } from './insert-overlay.js';
import { lookOf } from './look.js';
import { matteEngine, matteModelReady } from './matte.js';
import { headOver, scanTakeFace } from './take-face.js';

const rowOf = (db, id) => (id ? db.get('SELECT * FROM assets WHERE id = ?', id) : null);
const notesOf = (row) => parseJson(row?.meta_json, null) ?? {};
const JOINED = Object.freeze({ iw: 1080, ih: 1920 }); // his takes are joined at the size of the video
const SPARSE = Object.freeze({ rate: 0.5, maxSeconds: 120, timeoutMs: 3 * 60_000 }); // one picture every two seconds says where he sits

/** The parts of his takes a plan puts into the video: the sentences he kept, else its points. */
function partsOf({ lines = [], points = [] } = {}) {
  const kept = lines.filter((line) => line.status === 'kept');
  return (kept.length ? kept : points).filter((part) => part.takeId);
}

/**
 * His head in what the video shows of him { faceY, headTop, neck } (take-face.js headOver), or null when nobody measured it: over the parts of the takes his
 * clip is (or will be) joined from, else over the clip itself. The cloud's copy of a clip brings it along (`head`): the scans stay on this computer.
 */
export function headIn(db, pkg, clip = rowOf(db, pkg.presenter?.assetId)) {
  const notes = notesOf(clip);
  if (notes.head) return notes.head;
  const parts = clip && !notes.joinedFrom ? [] : partsOf(pkg.takePlan);
  if (parts.length) return headOver(parts.map((p) => ({ scan: notesOf(rowOf(db, p.takeId)).takeFace, start: p.start, end: p.end })));
  return headOver([{ scan: notes.takeFace, start: 0, end: Infinity }]);
}

/** A clip that was not joined from takes is scanned once, as the takes are (takes-job.js), and keeps its scan; one from before a scan kept the size of the picture is
 * made once more, for the size alone. Without the Python of the covers nothing happens. */
export async function scanOwnClip(db, pkg, { log = () => {}, scan = scanTakeFace } = {}) {
  const clip = rowOf(db, pkg.presenter?.assetId);
  const notes = notesOf(clip);
  if (!clip || notes.joinedFrom || notes.takeFace?.width || notes.head) return;
  const takeFace = await scan(clip.path, SPARSE).catch((err) => {
    log(`your face could not be measured in this clip (${String(err.message).slice(0, 160)})`, null, 'warn');
    return null;
  });
  if (takeFace) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...notesOf(rowOf(db, clip.id)), takeFace: { ...takeFace, ...notes.takeFace } }), clip.id);
}

const cutsOut = () => matteEngine() === 'rvm' || matteModelReady() || process.env.ASM_NO_MODEL_DOWNLOADS !== '1';
/** Whether the finished video has his cut-out, so that its title stands behind his head; a quick look has none, and shows him in that place all the same. */
const willCutOut = (pkg) => (pkg.presenter?.background === 'studio' || lookOf(pkg) === 'depth') && cutsOut();

/** Whether text cards lie over him: those the next render draws, or those in the finished video of a version that may not change any more. */
function textCards({ db, settings, version, pkg }) {
  if (!drawableInserts(pkg).length) return false;
  if (cardsAllowed(db, version)) return insertDrawState({ db, settings, version, pkg }) !== null;
  return parseJson(latestRender(db, version.id)?.timings_json, {})?.insertCards?.length > 0;
}

/** His head as shares of what is left of his picture without its black bars. */
export const inside = (head, bars) => (bars && head ? Object.fromEntries(Object.entries(head).map(([k, y]) => [k, (y * bars.ih - bars.y) / bars.h])) : head);

/**
 * His head for a split screen, or null: a picture wider than 9:16 is cut to the height of his part, which shows him whole as it is, and its rows are not those of the
 * video (over.shape.js seamUnder). His joined takes always have the video's shape.
 */
export function headInSplit(db, pkg, bars = null) {
  const clip = rowOf(db, pkg.presenter?.assetId);
  const { joinedFrom, takeFace, size = takeFace } = notesOf(clip); // the cloud's copy brings `size` along, never the scan
  const { w, h } = bars ?? (joinedFrom ? {} : { w: size?.width, h: size?.height });
  return h / w < 1.75 ? null : inside(headIn(db, pkg, clip), bars);
}

/**
 * { above: what the whole video plans above him (place.rule.js NOTHING_ABOVE), head, at(size, { cutOut, bars, stamp }) }: at() is his place for his picture of
 * iw x ih (his joined takes), with `faceY`, the height of that picture he is framed by. `stamp`: as if a stamp over his words came to it. `print`: as if a print of his stood above him.
 */
export function placing({ db, settings, version, pkg: saved, print }) {
  const pkg = withHisTakes(saved);
  const cards = textCards({ db, settings, version, pkg }) || layoutAwareApprovedKey(db, version.id, true) !== null;
  const above = { ...aboveHim({ db, settings, pkg, cards, print }), cutOut: willCutOut(pkg) };
  const head = headIn(db, pkg);
  return { above, head, at: (size = JOINED, { cutOut, bars = null, stamp = false } = {}) => placeOf({ settings, pkg, known: { above: stamp ? withStamp(above) : above, head: inside(head, bars) }, size, cutOut }) };
}

/**
 * For the drawing of "How it looks" (public/v5/features/how/sketch.model.js): what is above him on the whole screen whatever he chooses there (a page or a card on half
 * the screen is counted by the drawing itself), his head, and whether the app can cut him out. A video with nobody on screen yet is read as his recording.
 */
export function forSketch({ db, settings, version, pkg }) {
  const presenter = { ...pkg.presenter, mode: pkg.presenter?.mode === 'avatar' ? 'avatar' : 'camera', layout: 'face' };
  const scenes = pkg.scenes.map((s, i) => (i > 0 && ['page', 'motion'].includes(s.broll?.kind) ? { ...s, layout: 'face', shot: 'cutaway' } : s));
  const { above, head } = placing({ db, settings, version, pkg: { ...pkg, presenter, scenes } });
  return { above, head, cutsOut: cutsOut(), safeTop: settings.production.safeArea.top };
}
