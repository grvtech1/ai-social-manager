// "Show something real over the words" (an insert with the look `file`), the server's side: which of his files may stand
// over his words, and at which words of the video they may. The change of the draft itself is pure (edit-inserts.js).
import fs from 'node:fs';
import { paths } from '../config.js';
import { insideDir, isNetworkPath } from '../core/safe-paths.js';
import { parseJson } from '../core/util.js';
import { invalid } from '../core/errors.js';
import { probe } from '../media/ffmpeg.js';
import { OPENING_SECONDS } from '../media/over-draw.js';
import { CARD_VISUALS, chooseLayout, coldOpenPlays, sceneLayouts } from '../media/render.js';
import { CHOOSE_FILE, isMoving, OVER_KINDS } from './edit-inserts.js';
import { wordCutsOf } from './edit-words.js';
import { withHisTakes } from './editor-source.js';
import { secondsOf } from './files-list.js';

const KINDS = new Set([...OVER_KINDS.clip, ...OVER_KINDS.picture]);

/** True when a stored path is a file inside the app's own folder (a link that leads out of it is not). */
export const fileHere = (file) => Boolean(file) && !isNetworkPath(file) && fs.existsSync(file) && insideDir(paths.data, fs.realpathSync(file)) && fs.statSync(file).isFile();

/** The server's look at the file of an insert: { id, moving, seconds }, or a refusal in words. `measured`: lengths read just now, by id. */
export function overFile(db, contentId, assetId, measured = {}) {
  const row = db.get('SELECT id, kind, path, content_id, meta_json FROM assets WHERE id = ?', assetId);
  if (!row || !KINDS.has(row.kind)) throw invalid(CHOOSE_FILE);
  if (row.content_id !== null && row.content_id !== contentId) throw invalid('This file belongs to another video. Choose a file of this video or of your library, or bring it in here.');
  if (!fileHere(row.path)) throw invalid('This file is gone from this computer. Choose another one, or bring it in again.');
  const moving = isMoving(row.kind);
  return { id: row.id, moving, seconds: moving ? secondsOf(parseJson(row.meta_json, {})) ?? measured[row.id] ?? null : null };
}

/** The length of a clip that starts later than at its beginning, when no one has stored it yet: { [assetId]: seconds }, else {}. */
export async function measureOver(db, file, probeMedia = probe) {
  const row = file?.start > 0 ? db.get('SELECT id, kind, path, meta_json FROM assets WHERE id = ?', file.assetId) : null;
  if (!row || !isMoving(row.kind) || secondsOf(parseJson(row.meta_json, {})) || !fileHere(row.path)) return {};
  const seconds = Number((await probeMedia(row.path).catch(() => null))?.format?.duration);
  return seconds > 0 ? { [row.id]: seconds } : {};
}

const EPS = 1e-6;

/** What already stands at the words, in the words he reads. */
export const PLACE_WORDS = Object.freeze({
  'split-video': 'This whole video shows you and a clip, one above the other. There is no room for a picture over your words.',
  split: 'The video is split here: you and a clip, one above the other. Choose words where only you are in the picture.',
  'cold-open': 'Your opening clip plays over these words. Choose words after it.',
  'cta-card': 'The card at the end of the video stands over these words. Choose words before it.',
  opening: 'The first second of the video stays with you. Choose words that come after it.',
});

/** Whether a point shown with his face full frame has a card or a clip of its own over him. */
const hasCard = (scene) => scene.shot === 'cutaway' || ['page', 'motion', 'ai'].includes(scene.broll?.kind) || CARD_VISUALS.has(scene.visual?.type);

/**
 * placeReader({ db, settings, pkg }) -> (insert) -> what already stands at its words, so that nothing of his can be laid
 * there: null, or a key of PLACE_WORDS. Words that only touch such a place count. One reader for the refusal and the note.
 */
export function placeReader({ db, settings, pkg: saved }) {
  const pkg = withHisTakes(saved);
  const kept = pkg.scenes.flatMap((s) => (pkg.takePlan?.lines ?? []).filter((l) => l.sceneId === s.id && l.status === 'kept' && l.end > l.start));
  const under = (insert) => kept.filter((l) => l.takeId === insert.takeId && l.start < insert.to - EPS && l.end > insert.from + EPS);
  /** Seconds the video plays of a take from `from` to `to`: without its cut words, and shorter where he made them faster. */
  const played = (takeId, from, to) => {
    const uncut = (a, b) => wordCutsOf(pkg.takePlan, takeId).reduce((left, r) => left - Math.max(0, Math.min(r.to, b) - Math.max(r.from, a)), Math.max(0, b - a));
    const fast = (pkg.takePlan.speedRanges ?? []).filter((r) => r.takeId === takeId);
    return fast.reduce((left, r) => left - uncut(Math.max(r.from, from), Math.min(r.to, to)) * (1 - 1 / r.speed), uncut(from, to));
  };
  /** Seconds of kept words before the insert. The pauses between them add a little: the render counts the real frames. */
  const before = (insert, first) => kept.slice(0, kept.indexOf(first) + 1)
    .reduce((sum, line) => sum + played(line.takeId, line.start, line === first ? Math.max(line.start, insert.from) : line.end), 0);
  const whole = chooseLayout(db, settings, pkg);
  const layouts = sceneLayouts(db, settings, pkg);
  const opens = coldOpenPlays(db, settings, pkg);
  return (insert) => {
    if (whole === 'split') return 'split-video';
    const lines = under(insert);
    if (!lines.length) return null;
    const at = lines.map((l) => pkg.scenes.findIndex((s) => s.id === l.sceneId));
    if (at.some((i) => layouts[i] === 'split')) return 'split';
    if (opens && lines.includes(kept[0]) && kept[0].sceneId === pkg.scenes[0].id) return 'cold-open';
    if (at.some((i) => pkg.scenes[i].role === 'cta' && i === pkg.scenes.length - 1 && hasCard(pkg.scenes[i]))) return 'cta-card';
    return before(insert, lines[0]) < OPENING_SECONDS - EPS ? 'opening' : null;
  };
}

/** Refuses an insert whose words another picture of the video already has, and says which one. */
export function assertPlaceFree(context, insert) {
  const taken = placeReader(context)(insert);
  if (taken) throw invalid(PLACE_WORDS[taken]);
}
