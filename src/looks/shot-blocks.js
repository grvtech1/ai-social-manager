// P07 review H3 and H4, S12c: the scenes where a look would put a clip, a page or a shot into the video and the render would never play it. One pure answer, read
// by the Make screen's board (make-state.js, shot-apply.js) and by Apply (apply-looks.js, apply-service.js), so both say the same thing about the same scene.
//   shotBlocks(pkg, settings) -> frozen { [sceneId]: 'media' | 'opening' }   only the scenes that cannot take such a look (blocksLook: 3D, Paper drawing, AI clip, Real screen)
//     'media'    the scene shows his own media (visual.type 'media'): the render's clipSourceFor takes that first, so what the look puts in never plays
//     'opening'  the first point (role hook) of a face-first video: the render shows your face there, never an AI clip, a page, a card or his own media (render.js opensWithFace; it wins over 'media').
//                A cold open does not change that: it plays the clip of a LATER point (a stock clip or his screen recording, never an AI clip) over the hook's first words.
//   faceFirstVideo(settings, pkg) -> boolean   the render's own rule (src/media/render.js wantsFaceLayout, not exported there; the render module is not
//     loaded here). test/looks-shot-blocks.test.js pins it to chooseLayout on every presenter mode and layout; test/looks-visual-source.test.js pins the
//     opening to opensWithFace.
import { blockedReason } from '../cloud/ai-clips-rules.js';
import { presenterMode } from '../content/presenter.js';
import { lookOfPoint } from './from-storyboard.js';
import { takesShot } from './shot-manifest.js';

const BROLL_LOOKS = Object.freeze(['clip', 'screen']); // an AI clip and a captured page go into scene.broll too: the render ignores them in the same two places
/** True for a look that puts a clip, a page or a saved shot into scene.broll: 3D, Paper drawing (a saved shot), AI clip, Real screen (a captured page). Your face and Text card are not guarded (S12c's list). */
export const blocksLook = (look) => takesShot(look) || BROLL_LOOKS.includes(look);

const CLIP_VOICE = new Set(['camera', 'avatar']); // the presenters that are a clip of him (render.js CLIP_VOICE)

/** True when the presenter's clip is laid out face-first: its face fills the frame, and your face opens the video. */
export const faceFirstVideo = (settings, pkg) => CLIP_VOICE.has(presenterMode(pkg)) && (pkg.presenter?.layout ?? settings?.presenter?.cameraLayout) === 'face';

export function shotBlocks(pkg, settings) {
  if (!pkg) return Object.freeze({}); // no script yet
  const opening = faceFirstVideo(settings, pkg);
  const blocks = {};
  (pkg.scenes ?? []).forEach((scene, i) => {
    if (opening && i === 0 && scene.role === 'hook') blocks[scene.id] = 'opening'; // first: the render shows your face there, also over his own media
    else if (scene.visual?.type === 'media') blocks[scene.id] = 'media';
  });
  return Object.freeze(blocks);
}

/** An AI clip is stopped on two more kinds of lines, by the clip maker's own rule (ai-clips-rules.js blockedReason): 'first' (the shot that opens the video) and 'demo' (a demo step). */
const clipBlock = (pkg, lineId) => {
  const i = (pkg?.scenes ?? []).findIndex((s) => s.id === lineId);
  return i < 0 || !blockedReason(pkg.scenes[i], i, { preview: true }) ? null : i === 0 ? 'first' : 'demo';
};

/** Why a NEW shot of `look` could never be made for this line or play on it ('media' | 'opening' | 'first' | 'demo'), or null; also when the video shows that look there already. */
export const newShotBlock = (pkg, blocks, lineId, look) => (blocksLook(look) ? blocks[lineId] ?? (look === 'clip' ? clipBlock(pkg, lineId) : null) : null);

/** True when the saved video already shows this look (an AI clip or a page) on the line. */
export const shownThere = (pkg, lineId, look) => {
  const scene = BROLL_LOOKS.includes(look) ? pkg?.scenes?.find((s) => s.id === lineId) : null;
  return Boolean(scene) && lookOfPoint(scene, null).look === look;
};

/**
 * The block that stops `look` on this line, or null (an AI clip that is made already plays on the first shot and on a demo step too: 'first' and 'demo' stop only a new one). A NEW selection is refused; an AI clip or Real screen that the saved package already shows on the scene is not (the
 * video was made with it and is fine as rendered: the render just ignores it there), so it never newly stops Next: Check, an approval or a posted video. `blocks` = shotBlocks(pkg, settings).
 * 3D and Paper are not in the package as such, so their blocks always stand.
 */
export function blockFor(pkg, blocks, lineId, look) {
  const block = blocks[lineId] ?? null;
  return !block || !blocksLook(look) || shownThere(pkg, lineId, look) ? null : block;
}

/** The same exemption for "Mix looks for me": it never plans a look whose new shot could not be made there, and may keep one the video shows. */
export const mixBlock = (pkg, blocks, lineId, look) => (shownThere(pkg, lineId, look) ? null : newShotBlock(pkg, blocks, lineId, look));
