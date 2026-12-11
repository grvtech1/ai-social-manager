// The shots of Paper drawing lines on the Make screen (P1D D6). shotsOf (shot-rows.js) reads shot.render job rows; a Paper line has none,
// because one riso run draws the whole video. This puts the state of that run (the riso adapter's status, from riso_steps) over each
// Paper line and leaves every other shot as it is. Reads only.
//   withRisoStates(db, { contentId, versionId, shots, minutesFor }) -> frozen shots (new objects for Paper lines, the same objects for the rest)
import { riso } from './adapters/riso.js';

export function withRisoStates(db, { contentId, versionId, shots, minutesFor }) {
  if (!shots.some((s) => s.look === 'riso') || typeof versionId !== 'string') return shots;
  return Object.freeze(shots.map((shot) => {
    if (shot.look !== 'riso') return shot;
    const made = riso.status(db, { contentId, versionId, lineId: shot.lineId, look: 'riso' });
    const minutesLeft = made.state === 'making' ? minutesFor(shot.look, shot.lineId) : null;
    return Object.freeze({ ...shot, ...made, minutesLeft, ahead: made.ahead });
  }));
}
