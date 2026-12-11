// The Make screen's rows for 3D lines. shotsOf (shot-rows.js) reads shot.render jobs only; a 3D shot is an engine.reels preview job, so its
// real state comes from the 3D adapter. Pure over the database reads: the shots given are never changed.
//   withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor, scratchDir?, settings?, root? }) -> frozen shots, the 3D ones with the adapter's state
// `shots` = shotsOf's rows; `lines` = [{ lineId, look, textHash }]; `minutesFor(look, lineId)` = the history minutes of a shot, or null.
// `scratchDir` = the engine's scratch folder (else the one in the `settings` engine block, as the preview route reads it): a finished shot whose
// preview file is no longer there is "gone", not "ready". `root` = the reels folder (default: the shot writer's).
// The 3D jobs of the video and the queue are read ONCE for the whole call, not once for each line.
// A 3D line with no job of its words keeps the row it had. Same shape as the clip and Paper overlays (withClipStates, withRisoStates).
import { threeD } from './adapters/3d.js';
import { heavyQueue } from './shot-rows.js';
import { previewThere, scratchDirOf } from './three-d-preview.js';
import { threeDJobs } from './three-d-jobs.js';

export function withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor, scratchDir, settings, root }) {
  if (typeof versionId !== 'string' || !versionId) return Object.freeze([...shots]);
  const hashOf = new Map(lines.map((l) => [l.lineId, l.textHash]));
  if (!shots.some((s) => s.look === '3d')) return Object.freeze([...shots]);
  const folder = scratchDir ?? scratchDirOf(settings);
  const known = { jobs: threeDJobs(db, contentId, { root }), queue: heavyQueue(db), previewThere: (row) => previewThere(row, folder) };
  return Object.freeze(shots.map((shot) => {
    if (shot.look !== '3d') return shot;
    const found = threeD.status(db, { contentId, versionId, lineId: shot.lineId, look: '3d', textHash: hashOf.get(shot.lineId) }, known);
    if (found.state === 'none') return shot;
    const { state, progress, position, ahead, previewUrl, seconds, error } = found;
    return Object.freeze({ ...shot, state, progress, position, ahead, previewUrl, seconds, error, minutesLeft: state === 'making' ? minutesFor(shot.look, shot.lineId) : null });
  }));
}
