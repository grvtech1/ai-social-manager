// The pure planner: what the plan route writes. One entry for each line that has no valid look yet, planned from what the
// scene already shows (from-storyboard.js). Owner rows and valid AI rows are never planned again.
import { lookOfPoint } from './from-storyboard.js';
import { resolveLooks } from './resolve.js';
import { lineHash } from './text-hash.js';

/** -> frozen [{ lineId, look, reason, textHash, rev }], the shape applyPlan (line-looks.js) takes. */
export function planLooks({ scenes, storyboard, rows, rewritten }) {
  const entryOf = new Map((storyboard?.scenes ?? []).map((e) => [e.sceneId, e]));
  const sceneOf = new Map(scenes.map((s) => [s.id, s]));
  return Object.freeze(resolveLooks({ scenes, rows, rewritten })
    .filter((line) => !line.planned)
    .map((line) => {
      const scene = sceneOf.get(line.lineId);
      const { look, reason } = lookOfPoint(scene, entryOf.get(line.lineId) ?? null);
      return Object.freeze({ lineId: line.lineId, look, reason, textHash: lineHash(scene.narration), rev: line.rev });
    }));
}
