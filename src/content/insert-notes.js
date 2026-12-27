// Why an insert of the draft is not, or may not be, in the video (B1 / S5b). Computed when the draft is read and sent with it
// (`insertNotes`); never saved, no schema field, no editNotes code. The Edit screen's insert panel says it in words
// (public/v5/features/edit/insert-note.model.js). One note per insert, the most blocking reason first:
//   off > approved > no piece left (take gone > its line left out or moved > every word cut) > split layout >
//   clip without cut geometry; a look that waits (3D, Real screen, Paper) has its own note. No note = the card is in the video.
// A file of his over the words (over-words.js) is drawn whatever the switch says: approved > file gone > no piece left > what
// already stands there, by its own name and in his words (`say`, PLACE_WORDS) > clip without cut geometry.
import { cardsAllowed, clipGeometry, drawableInserts } from '../media/insert-overlay.js';
import { drawnIn } from '../media/over-draw.js';
import { chooseLayout, coldOpenPlays, sceneLayouts } from '../media/render.js';
import { fileInserts } from './edit-inserts.js';
import { insideLine, isCutIn, keptLinesOf, wordCutsOf } from './edit-words.js';
import { beforeFirstJoin, withHisTakes } from './editor-source.js';
import { fileHere, PLACE_WORDS, placeReader } from './over-words.js';
import { getItem, latestRender } from './store.js';
import { DRAFT_REFUSED_STATES } from '../media/locked-states.js';
import { parseJson } from '../core/util.js';

const WAITS = Object.freeze({ '3d': 'waits-3d', screen: 'waits-screen', paper: 'waits-paper' });
const keyOf = (insert) => `${insert.takeId}:${insert.fromWord}`;

/** The inserts the finished render of this version recorded as drawn (a render made before B1 recorded none). */
function drawnBy(db, version) {
  const recorded = parseJson(latestRender(db, version.id)?.timings_json, {})?.insertCards;
  return new Set(Array.isArray(recorded) ? recorded.map(keyOf) : []);
}

/** [{ takeId, fromWord, code, count? }] for the inserts of `pkg` that are not in the video, each with its one reason. */
export function insertNotes({ db, settings, version, pkg: saved, contentId }) {
  const pkg = withHisTakes(saved);
  const inserts = pkg?.editSettings?.inserts ?? [];
  if (!inserts.length) return [];
  const drawable = new Set(drawableInserts(pkg));
  const files = new Set(fileInserts(pkg));
  const off = !settings.production.editorCards;
  const frozen = (!off || files.size > 0) && !cardsAllowed(db, version);
  const drawn = frozen ? drawnBy(db, version) : null;
  const shown = frozen ? drawnIn(latestRender(db, version.id)) : null;
  // "Make a new version" is offered only where a draft can be opened; an uploading or published video has no note.
  const noDraft = frozen && DRAFT_REFUSED_STATES.includes(getItem(db, version.content_id).state);
  const missing = frozen ? (off ? 0 : [...drawable].filter((i) => !drawn.has(keyOf(i))).length) + [...files].filter((i) => !shown(i)).length : 0;
  const takes = new Set(db.all("SELECT id FROM assets WHERE kind = 'take_video' AND content_id = ?", contentId).map((row) => row.id));
  const byLines = pkg.takePlan?.engine === 'lines';
  let layout; // read once, and only when a card gets that far
  let perScene;
  let coldOpen;
  let geometry;
  // A split picture covers the card when its point is a split point of a mixed video, or it sits on the sentence the cold open plays over.
  const covered = (insert) => {
    layout ??= chooseLayout(db, settings, pkg);
    if (layout === 'split') return true;
    const line = byLines ? keptLinesOf(pkg.takePlan, insert.takeId).find((l) => insideLine({ start: insert.from, end: insert.to }, l)) : null;
    const at = line ? pkg.scenes.findIndex((s) => s.id === line.sceneId) : -1;
    if (at < 0) return false;
    perScene ??= sceneLayouts(db, settings, pkg);
    if (perScene[at] === 'split') return true;
    const first = at === 0 && pkg.takePlan.lines.find((l) => l.status === 'kept' && l.end > l.start && l.sceneId === line.sceneId);
    return first === line && (coldOpen ??= coldOpenPlays(db, settings, pkg));
  };
  /** Why no word of it is in the video any more; null when one is left. */
  const wordsGone = (insert) => {
    if (!takes.has(insert.takeId)) return { code: 'take-gone' };
    if (byLines && !keptLinesOf(pkg.takePlan, insert.takeId).some((line) => insideLine({ start: insert.from, end: insert.to }, line))) return { code: 'line-out' };
    const isCut = isCutIn(wordCutsOf(pkg.takePlan, insert.takeId));
    return Array.from({ length: insert.toWord - insert.fromWord + 1 }, (_, k) => insert.fromWord + k).every(isCut) ? { code: 'all-cut' } : null;
  };
  const noCuts = () => {
    if (beforeFirstJoin(saved)) return null; // its clip is made when he presses Next, with its cuts
    geometry ??= clipGeometry(pkg.presenter?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', pkg.presenter.assetId) : null);
    return geometry ? null : { code: 'no-geometry' };
  };
  const standsThere = files.size ? placeReader({ db, settings, pkg }) : null;
  const fileReason = (insert) => {
    if (frozen) return noDraft || shown(insert) ? null : { code: 'approved', count: missing };
    if (!fileHere(db.get('SELECT path FROM assets WHERE id = ?', insert.file.assetId)?.path)) return { code: 'file-gone' };
    const gone = wordsGone(insert);
    const taken = gone ? null : standsThere(insert);
    return gone ?? (taken ? { code: taken, say: PLACE_WORDS[taken] } : noCuts());
  };
  const reasonOf = (insert) => {
    if (files.has(insert)) return fileReason(insert);
    if (!drawable.has(insert)) return WAITS[insert.look] ? { code: WAITS[insert.look] } : null;
    if (off) return { code: 'off' };
    if (frozen) return noDraft || drawn.has(keyOf(insert)) ? null : { code: 'approved', count: missing };
    return wordsGone(insert) ?? (covered(insert) ? { code: 'split' } : noCuts());
  };
  return inserts.flatMap((insert) => {
    const reason = reasonOf(insert);
    return reason ? [{ takeId: insert.takeId, fromWord: insert.fromWord, ...reason }] : [];
  });
}
