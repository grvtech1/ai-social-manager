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

/** How many lines a Paper run draws for these scenes (every spoken line: a long scene gives more than one). */
export const risoLineCount = (scenes) => scenes.reduce((n, scene) => n + groupsIn(scene), 0);

/** The scenes and the folder name of a script version of this video, or null when it is not one. */
function scriptOf(db, { contentId, versionId }) {
  const row = db.get('SELECT content_id, version_no, package_json FROM content_versions WHERE id = ?', versionId);
  const scenes = parseJson(row?.package_json, null)?.scenes;
  if (!row || row.content_id !== contentId || !Array.isArray(scenes)) return null;
  return { scenes, reelRel: slugFor(contentId, row.version_no) };
}

/** True when the line is a scene of this script that has no spoken words (so no Paper line to draw). */
export function hasNoWords(db, shot) {
  const scene = scriptOf(db, shot)?.scenes.find((s) => s?.id === shot.lineId);
  return Boolean(scene) && groupsIn(scene) === 0;
}

/** The newest stills step made for this script version (a failed one too): { step, reelRel, scenes }, or null. */
export function risoRunOf(db, shot) {
  const script = scriptOf(db, shot);
  const episode = script ? getEpisodeByReelRel(db, script.reelRel) : null;
  const key = `content:${shot.versionId}`;
  const step = episode ? listStepsForEpisode(db, episode.id).find((s) => s.kind === 'stills' && s.input_key === key && !GONE_STATES.includes(s.status)) : null;
  return step ? { step, ...script } : null;
}

const stillName = (n) => new RegExp(`^l0*${n}e?(?:_[\\d.]+)?\\.(?:jpe?g|png)$`, 'i');

/** The picture of a line in a run, only from inside `root`; null when it is not there. */
export function stillOfRun(root, { step, reelRel, scenes }, lineId) {
  const n = risoLineNumber(scenes, lineId);
  if (typeof root !== 'string' || !path.isAbsolute(root)) return null; // an empty name would be the folder the app runs in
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
  const isPicture = (file) => {
    const real = realOf(file);
    try {
      return inside(realRoot, real) && fs.statSync(real).isFile();
    } catch {
      return false; // it vanished while it was looked at
    }
  };
  return names.map((name) => path.join(dir, name)).find(isPicture) ?? null;
}

/** The picture of a line of this script version, or null: no finished run, no such line, no file, or a file outside the folder. */
export function findRisoStill(db, { root, contentId, versionId, lineId }) {
  const run = risoRunOf(db, { contentId, versionId });
  return run && FINISHED.includes(run.step.status) ? stillOfRun(root, run, lineId) : null;
}
