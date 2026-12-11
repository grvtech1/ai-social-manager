// Where the Paper drawing of a line lives, and the confined way to find it (P1D D6).
//   <reels folder>/<reel>/app/stills/<stills step id>/stills/l<NN>e_<seconds>.jpg   (the engine names them; NN = the number of the Paper line)
// One Paper run draws every line of the video. A line of the Make screen is a scene; the run numbers its own lines (a long scene is
// cut in two or more), so a scene's drawing is the first Paper line of that scene. Reads only. The folder and the step come from the
// database and the line's number from the script: nothing the browser sends becomes a path. A link out of the folder is not followed.
import fs from 'node:fs';
import path from 'node:path';
import { parseJson } from '../../core/util.js';
import { slugFor } from '../../riso/from-content/folder.js';
import { scriptLines } from '../../riso/from-content/lines.js';
import { getEpisodeByReelRel, listStepsForEpisode } from '../../riso/steps-store.js';
import { inside, realOf } from '../preview-files.js';

export const FINISHED = Object.freeze(['done', 'accepted']);
const GONE_STATES = ['superseded', 'cancelled'];
const NAME = /^[\w-]{1,120}$/;

const groupsIn = (scene) => {
  try {
    return scriptLines({ scenes: [scene] }).length;
  } catch {
    return 0; // a scene with no words has no Paper line
  }
};

/** The number of the first Paper line of this scene, or null when the scene is not in the script or has no spoken words. */
export function risoLineNumber(scenes, lineId) {
  let n = 1;
  for (const scene of scenes) {
    if (scene?.id === lineId) return groupsIn(scene) > 0 ? n : null;
    n += groupsIn(scene);
  }
  return null;
}

/** The newest stills step of this script version (a failed one too): { step, reelRel, scenes }, or null. */
export function risoRunOf(db, { contentId, versionId }) {
  const row = db.get('SELECT content_id, version_no, package_json FROM content_versions WHERE id = ?', versionId);
  const scenes = parseJson(row?.package_json, null)?.scenes;
  if (!row || row.content_id !== contentId || !Array.isArray(scenes)) return null;
  const reelRel = slugFor(contentId, row.version_no);
  const episode = getEpisodeByReelRel(db, reelRel);
  const step = episode ? listStepsForEpisode(db, episode.id).find((s) => s.kind === 'stills' && !GONE_STATES.includes(s.status)) : null;
  return step ? { step, reelRel, scenes } : null;
}

const stillName = (n) => new RegExp(`^l0*${n}e?(?:_[\\d.]+)?\\.(?:jpe?g|png)$`, 'i');

/** The picture of a line in a run, only from inside `root`; null when it is not there. */
export function stillOfRun(root, { step, reelRel, scenes }, lineId) {
  const n = risoLineNumber(scenes, lineId);
  if (!n || !NAME.test(reelRel) || !NAME.test(step.id)) return null;
  const dir = path.join(root, reelRel, 'app', 'stills', step.id, 'stills');
  const realRoot = realOf(root);
  if (!realRoot || !inside(realRoot, realOf(dir))) return null;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((name) => stillName(n).test(name)).sort();
  } catch {
    return null;
  }
  const found = names.map((name) => path.join(dir, name)).find((file) => {
    const real = realOf(file);
    return inside(realRoot, real) && fs.statSync(real).isFile();
  });
  return found ?? null;
}

/** The picture of a line of this script version, or null: no finished run, no such line, no file, or a file outside the folder. */
export function findRisoStill(db, { root, contentId, versionId, lineId }) {
  const run = risoRunOf(db, { contentId, versionId });
  return run && FINISHED.includes(run.step.status) ? stillOfRun(root, run, lineId) : null;
}
