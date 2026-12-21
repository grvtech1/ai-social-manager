// P08 C5: a line whose full-size shot is a file he chose (a clip from one of his reels, his own Paper drawing) says so on the Make screen.
// Reads only, and only while the switch engineReels.shotPromotion (in `settings`) is exactly true: with it off a row is returned as it was.
//   withPickStates(db, shots, { contentId, lines, settings }) -> frozen shots; a 3D or Paper line whose newest saved shot is a pick gains two keys:
//     pick  = { route, url, from? }   route = 'stage-range' | 'riso-still' | 'riso-segment'; url = the saved file, read as any made clip (GET /api/content/:id/clips/:assetId);
//             from = for a clip from his reels, the second of the reel it starts at (the saved frame range f0 / 30, to a tenth)
//     saved = the reader's verdict { verdict, reason } of that shot (shot-manifest.js readShot): the place and the size of the file are looked at, nothing is hashed
// `lines` = [{ lineId, look, textHash, seconds }] (make-state's shotLines). The shot read is the newest of the words the line has now, else the newest of the line:
// a pick of other words stays shown, with its reason ("the words changed"), and is never taken for the pick of the words now. Every other row keeps its keys.
import { shotSeconds } from './line-seconds.js';
import { fitsLook, LOOK_ROUTES, readShot, takesShot } from './shot-manifest.js';
import { recordedFacts } from './shot-master.js';
import { FPS } from './stage-timeline.js';
import { savedShots } from './three-d-rows.js';

const PICK_ROUTES = Object.freeze(['stage-range', ...LOOK_ROUTES.riso]);

/** The second of the reel a clip pick starts at, from the saved manifest (origin.stage.range.f0, 30 frames a second), to a tenth; null for any other route or a damaged range. */
const startSecond = (origin) => {
  const f0 = origin?.stage?.range?.f0;
  return origin?.route === 'stage-range' && Number.isInteger(f0) && f0 >= 0 ? Math.round((f0 / FPS) * 10) / 10 : null;
};

export function withPickStates(db, shots, { contentId, lines, settings }) {
  if (settings?.engineReels?.shotPromotion !== true || !shots.some((s) => takesShot(s.look))) return shots;
  const lineOf = new Map(lines.map((l) => [l.lineId, l]));
  let saved = null;
  const savedList = () => (saved ??= savedShots(db, contentId)); // read once for the whole call
  return Object.freeze(shots.map((shot) => {
    const line = lineOf.get(shot.lineId);
    if (!line || !takesShot(shot.look)) return shot;
    const mine = savedList().filter((s) => s.shot.line?.contentId === contentId && s.shot.line?.lineId === shot.lineId && fitsLook(shot.look, s.shot));
    const found = mine.find((s) => s.shot.line.textHash === line.textHash) ?? mine[0];
    if (!found || !PICK_ROUTES.includes(found.shot.origin?.route)) return shot;
    const verdict = readShot(found.shot, { contentId, textHash: line.textHash, secondsWanted: shotSeconds(line.seconds), file: recordedFacts(found.row.path, found.shot.master, found.row.sha256) });
    const from = startSecond(found.shot.origin);
    return Object.freeze({ ...shot, pick: Object.freeze({ route: found.shot.origin.route, url: `/api/content/${contentId}/clips/${found.row.id}`, ...(from === null ? {} : { from }) }), saved: verdict });
  }));
}
