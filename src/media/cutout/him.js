// Who cuts him out for the effects host (files.him in footage-render.js): the take a part's words are from, its empty wall,
// the same crop, look and punch-in his own picture got, then the cut-out of the part's frames.
import fs from 'node:fs';
import { FPS } from '../../footage-fx/frames.js';
import { JOIN } from '../assemble.js';
import { JUMP_ZOOM, MIN_SHOT } from '../split.js';
import { cutOutFrames } from './cutout.js';
import { cutOutModels } from './model.js';
import { wallOfTake } from './wall.js';

const NOT_HIS_ROOM = 'This effect needs your own wall in the picture. Choose the plain background for this video and make it again.';
const NO_TAKE = 'The recording of this point is not on this computer, so the wall behind you is not known. Record the point again to use this effect.';
/** How the wall goes through the encode of his picture: a short shot as filmed, then one with the punch-in. */
export const WALL_SHOT = Object.freeze({ sceneStarts: [0, MIN_SHOT], cutTimes: [], total: MIN_SHOT + 0.2 });
const ZOOMED_AT = Math.round((MIN_SHOT + 0.1) * FPS);
/** For all cut-outs of one video together: a render is stopped after 150 minutes (jobs/worker.js), and then there is no video at all. */
const ALL_MS = 60 * 60_000;

/** Where his picture was pushed down by `shift` rows: the end of the wall that goes on above it (wall-above.js), which is no part of the take. */
function topOf(shift, zoom, faceAt) {
  const middle = Math.round(faceAt * JOIN.h); // the punch-in grows around his face
  const row = Math.max(0, Math.ceil(middle + (shift - middle) * zoom));
  return { copied: row, mixed: row };
}

/**
 * `presenter`: the finished picture of him; `encode(file, out, more)`: the encode that made it, for another file, as
 * WALL_SHOT; `zooms`: its frames with the punch-in; `stand`: his place in the frame (place.rule.js); `effects`: the video's effects;
 * `ownRoom`: false when his room was replaced or softened. Returns the function the host asks for each part. The two models
 * come first, so nobody waits for a wall that cannot be used; they and each wall are asked for once, also when the answer is no.
 */
export function himFor({ db, contentId, effects, presenter, encode, zooms, stand = { shift: 0, faceAt: 0.5 }, ownRoom, log, models = cutOutModels, find = wallOfTake, cut = cutOutFrames }) {
  let files = null;
  let until = null;
  const left = () => until - Date.now(); // one that is kept is given also when no time is left
  const { shift, faceAt } = stand;
  const tops = shift ? { plain: topOf(shift, 1, faceAt), near: topOf(shift, 1 + JUMP_ZOOM, faceAt) } : null;
  const walls = new Map(); // one a take
  const wallFor = async (take, signal) => {
    const found = await find({ file: take.path, hash: take.sha256, signal, log, models: async () => files, totalMs: left() });
    if (found.failed) return found;
    if (!found.file) return { ...found, zooms };
    const file = await encode(found.file, `presenter_wall_${take.id}.mp4`, {});
    const known = found.known ? await encode(found.known, `presenter_known_${take.id}.mp4`, { alpha: true }) : null;
    return { file, known, wallKnown: found.wallKnown, zoomedAt: ZOOMED_AT, zooms, tops };
  };
  return async ({ part, first, count, signal }) => {
    if (!ownRoom) return { failed: NOT_HIS_ROOM };
    const ids = part.behindId ? [part.behindId] : part.id.split('+'); // the effect behind him, not a zoom that shares the part
    const { takeId } = effects.find((e) => ids.includes(e.id)).anchor;
    const take = db.get("SELECT id, path, sha256 FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, contentId);
    if (!take || !fs.existsSync(take.path)) return { failed: NO_TAKE };
    until ??= Date.now() + ALL_MS;
    files ??= await models({ signal, log });
    if (files.failed) return files;
    if (!walls.has(take.id)) walls.set(take.id, await wallFor(take, signal));
    const wall = walls.get(take.id);
    if (wall.failed) return wall;
    return cut({ source: presenter, frames: { first, count }, wall, box: part.inputs?.him?.box, signal, log, models: async () => files, totalMs: left() });
  };
}
