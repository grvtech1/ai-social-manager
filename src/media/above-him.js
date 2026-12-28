// What a face-first video plans above his head, worked out from its package before anything is encoded: the finished video, a quick look, one section of it and
// the player are all given the same answer, and so the same place for him (place.rule.js hisPlace).
import { effectsOf } from '../content/edit-effects.js';
import { fileInserts } from '../content/edit-inserts.js';
import { hookLineOf } from '../qc/hook.js';
import { leastBeatZone, sceneBeats } from './beats.js';
import { insertCardBox } from './insert-overlay.js';
import { CARD_VISUALS, clipSourceFor, opensWithFace, sceneLayouts } from './render.js';
import { hookBoxSvg, hookRoom } from './slides.js';
import { HAIR_GAP, withStamp } from '../../public/v5/features/edit/place.rule.js';

/** The room a print of his own file needs above his head. */
export const PRINT_ROOM = 300;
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
 * { cards, title, hair, zone, fixed? }: whether cards lie above him (`cards`: some that its points do not name), whether it opens with a title, the row his hair has to
 * stay under for the title, the pop-ups, his prints and a stamp at their smallest (0: nothing is there), the height the pop-ups and prints need, and whether one of them
 * cannot get smaller or go out of his way (a print, a stamp). `print`: whether a print of his stands there.
 */
export function aboveHim({ db, settings, pkg, cards = false, print = fileInserts(pkg).some((insert) => insert.file.place === 'print') }) {
  const layouts = sceneLayouts(db, settings, pkg);
  const over = pkg.scenes.map((scene, i) => overPoint(db, scene, i, layouts[i]));
  const box = insertCardBox({ safeTop: settings.production.safeArea.top, headTopY: 0 });
  const title = over.includes('title');
  const zone = Math.max(print ? PRINT_ROOM : 0, ...pkg.scenes.filter((_, i) => over[i] === 'beats').map((scene) => leastZone(scene, box.w)));
  const hair = Math.max(
    title ? hookBoxSvg(hookLineOf(pkg), 0).h - hookRoom(settings, 0) : 0,
    zone ? box.y + zone + HAIR_GAP : 0,
  );
  const above = { cards: cards || over.includes('cards'), title, hair, zone, ...(print ? { fixed: true } : {}) };
  return settings.production.footageEffects && effectsOf(pkg).some((e) => e.effect === 'stamp') ? withStamp(above) : above;
}
