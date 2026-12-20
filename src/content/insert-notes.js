// Why an insert of the draft is not, or may not be, in the video (B1 / S5b). Computed when the draft is read and sent with it
// (`insertNotes`); never saved, no schema field, no editNotes code. The Edit screen's insert panel says it in words
// (public/v5/features/edit/insert-note.model.js). One note per insert, the most blocking reason first:
//   off > approved > no piece left (take gone > its line left out or moved > every word cut) > split layout >
//   clip without cut geometry; a look that waits (3D, Real screen, Paper) has its own note. No note = the card is in the video.
import { cardsAllowed, clipGeometry, drawableInserts } from '../media/insert-overlay.js';
import { chooseLayout } from '../media/render.js';
import { insideLine, isCutIn, keptLinesOf, wordCutsOf } from './edit-words.js';
import { latestRender } from './store.js';
import { parseJson } from '../core/util.js';

const WAITS = Object.freeze({ '3d': 'waits-3d', screen: 'waits-screen', paper: 'waits-paper' });
const keyOf = (insert) => `${insert.takeId}:${insert.fromWord}`;

/** The inserts the finished render of this version recorded as drawn (a render made before B1 recorded none). */
function drawnBy(db, version) {
  const recorded = parseJson(latestRender(db, version.id)?.timings_json, {})?.insertCards;
  return new Set(Array.isArray(recorded) ? recorded.map(keyOf) : []);
}

/** [{ takeId, fromWord, code, count? }] for the inserts of `pkg` that are not in the video, each with its one reason. */
export function insertNotes({ db, settings, version, pkg, contentId }) {
  const inserts = pkg?.editSettings?.inserts ?? [];
  if (!inserts.length) return [];
  const drawable = new Set(drawableInserts(pkg));
  const off = !settings.production.editorCards;
  const frozen = !off && !cardsAllowed(db, version);
  const drawn = frozen ? drawnBy(db, version) : null;
  const missing = frozen ? [...drawable].filter((i) => !drawn.has(keyOf(i))).length : 0;
  const takes = new Set(db.all("SELECT id FROM assets WHERE kind = 'take_video' AND content_id = ?", contentId).map((row) => row.id));
  const byLines = pkg.takePlan?.engine === 'lines';
  let layout; // read once, and only when a card gets that far
  let geometry;
  const reasonOf = (insert) => {
    if (!drawable.has(insert)) return WAITS[insert.look] ? { code: WAITS[insert.look] } : null;
    if (off) return { code: 'off' };
    if (frozen) return drawn.has(keyOf(insert)) ? null : { code: 'approved', count: missing };
    if (!takes.has(insert.takeId)) return { code: 'take-gone' };
    if (byLines && !keptLinesOf(pkg.takePlan, insert.takeId).some((line) => insideLine({ start: insert.from, end: insert.to }, line))) return { code: 'line-out' };
    const isCut = isCutIn(wordCutsOf(pkg.takePlan, insert.takeId));
    if (Array.from({ length: insert.toWord - insert.fromWord + 1 }, (_, k) => insert.fromWord + k).every(isCut)) return { code: 'all-cut' };
    layout ??= chooseLayout(db, settings, pkg);
    if (layout === 'split') return { code: 'split' };
    geometry ??= clipGeometry(pkg.presenter?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', pkg.presenter.assetId) : null);
    return geometry ? null : { code: 'no-geometry' };
  };
  return inserts.flatMap((insert) => {
    const reason = reasonOf(insert);
    return reason ? [{ takeId: insert.takeId, fromWord: insert.fromWord, ...reason }] : [];
  });
}
