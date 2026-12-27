// What a face-first video plans above his head, worked out from its package before anything is encoded: the finished video, a quick look, one section of it and
// the player are all given the same answer, and so the same place for him (place.rule.js hisPlace).
import { fileInserts } from '../content/edit-inserts.js';
import { hookLineOf } from '../qc/hook.js';
import { leastBeatZone, sceneBeats } from './beats.js';
import { HAIR_GAP, insertCardBox } from './insert-overlay.js';
import { CARD_VISUALS, clipSourceFor, opensWithFace, sceneLayouts } from './render.js';
import { faceFrame, hookBoxSvg } from './slides.js';

/** The room a print of his own file needs above his head. */
export const PRINT_ROOM = 300;
const HOOK_EDGE = 14; // of the title's picture that is only shadow
const FOOTAGE = new Set(['stock', 'recording', 'ai']);
const FILLS = new Set(['page', 'motion', 'ai']); // they cover the whole frame of a point that is not split

/** What a point shows above him: 'title', 'cards', 'beats' or null. */
function overPoint(db, scene, i, layout) {
  const { kind, asset } = clipSourceFor(db, scene);
  if (layout === 'split') return FOOTAGE.has(kind) || asset?.kind === 'screen_recording' ? null : 'cards';
  if (opensWithFace(true, i, scene)) return 'title';
  if (FILLS.has(kind) || scene.shot === 'cutaway') return null;
  return kind === 'recording' || CARD_VISUALS.has(scene.visual.type) ? 'cards' : 'beats';
}

/** The lowest zone every pop-up of a point can be drawn in; the items of a checklist stand over each other. */
function leastZone(scene, w) {
  const beats = sceneBeats(scene);
  return Math.max(0, ...beats.map((beat, i) => leastBeatZone(beat, { w, stack: beats.slice(0, i).filter((b) => b.kind === 'check').length })));
}

/**
 * { cards, title, hair, zone }: whether cards lie above him (`cards`: some that its points do not name), whether it opens with a title, the row his hair has to
 * stay under for the title, the pop-ups and his prints at their smallest (0: nothing is there), and the height the pop-ups need.
 */
export function aboveHim({ db, settings, pkg, cards = false }) {
  const layouts = sceneLayouts(db, settings, pkg);
  const over = pkg.scenes.map((scene, i) => overPoint(db, scene, i, layouts[i]));
  const box = insertCardBox({ safeTop: settings.production.safeArea.top, headTopY: 0 });
  const title = over.includes('title');
  const zone = Math.max(0, ...pkg.scenes.filter((_, i) => over[i] === 'beats').map((scene) => leastZone(scene, box.w)));
  const print = fileInserts(pkg).some((insert) => insert.file.place === 'print');
  const hair = Math.max(
    title ? titleTop(settings) + hookBoxSvg(hookLineOf(pkg), 0).h - HOOK_EDGE + HAIR_GAP : 0,
    zone ? box.y + zone + HAIR_GAP : 0,
    print ? box.y + PRINT_ROOM + HAIR_GAP : 0,
  );
  return { cards: cards || over.includes('cards'), title, hair, zone };
}

const titleTop = (settings) => faceFrame(settings).hookY;

/** The most the opening title's picture may be high to stay clear of hair at this row. */
export const titleRoom = (settings, hairAt) => hairAt - HAIR_GAP + HOOK_EDGE - titleTop(settings);
