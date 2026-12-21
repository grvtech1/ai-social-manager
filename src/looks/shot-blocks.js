// P07 review H3 and H4: the scenes where a saved 3D shot would be put into the video and then never played. One pure answer, read by the Make screen's board
// (make-state.js, shot-apply.js) and by Apply (apply-service.js), so both say the same thing about the same scene.
//   shotBlocks(pkg, settings) -> frozen { [sceneId]: 'media' | 'opening' }   only the scenes that cannot take a 3D shot
//     'media'    the scene shows his own media (visual.type 'media'): the render's clipSourceFor takes that first, so the AI clip never plays
//     'opening'  the first point (role hook) of a face-first video: the render skips an AI clip there, your face opens the video
//   faceFirstVideo(settings, pkg) -> boolean   the render's own rule (src/media/render.js wantsFaceLayout, not exported there; the render module is not
//     loaded here). test/looks-shot-blocks.test.js pins it to chooseLayout on every presenter mode and layout.
import { presenterMode } from '../content/presenter.js';

const CLIP_VOICE = new Set(['camera', 'avatar']); // the presenters that are a clip of him (render.js CLIP_VOICE)

/** True when the presenter's clip is laid out face-first: its face fills the frame, and your face opens the video. */
export const faceFirstVideo = (settings, pkg) => CLIP_VOICE.has(presenterMode(pkg)) && (pkg.presenter?.layout ?? settings?.presenter?.cameraLayout) === 'face';

export function shotBlocks(pkg, settings) {
  if (!pkg) return Object.freeze({}); // no script yet
  const opening = faceFirstVideo(settings, pkg);
  const blocks = {};
  (pkg.scenes ?? []).forEach((scene, i) => {
    if (scene.visual?.type === 'media') blocks[scene.id] = 'media';
    else if (opening && i === 0 && scene.role === 'hook') blocks[scene.id] = 'opening';
  });
  return Object.freeze(blocks);
}
