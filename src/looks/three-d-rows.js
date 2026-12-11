// The Make screen's rows for 3D lines. shotsOf (shot-rows.js) reads shot.render jobs only; a 3D shot is an engine.reels preview job, so its
// real state comes from the 3D adapter. Pure over the database reads: the shots given are never changed.
//   withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor }) -> frozen shots, the 3D ones with the adapter's state
// `shots` = shotsOf's rows; `lines` = [{ lineId, look, textHash }]; `minutesFor(look, lineId)` = the history minutes of a shot, or null.
// A 3D line with no job of its words keeps the row it had. Same shape as the clip and Paper overlays (withClipStates, withRisoStates).
import { threeD } from './adapters/3d.js';

export function withThreeDStates(db, shots, { contentId, versionId, lines, minutesFor }) {
  if (typeof versionId !== 'string' || !versionId) return Object.freeze([...shots]);
  const hashOf = new Map(lines.map((l) => [l.lineId, l.textHash]));
  return Object.freeze(shots.map((shot) => {
    if (shot.look !== '3d') return shot;
    const found = threeD.status(db, { contentId, versionId, lineId: shot.lineId, look: '3d', textHash: hashOf.get(shot.lineId) });
    if (found.state === 'none') return shot;
    const { state, progress, position, ahead, previewUrl, seconds, error } = found;
    return Object.freeze({ ...shot, state, progress, position, ahead, previewUrl, seconds, error, minutesLeft: state === 'making' ? minutesFor(shot.look, shot.lineId) : null });
  }));
}
