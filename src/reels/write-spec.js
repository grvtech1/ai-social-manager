// P1D D7: writes a one-shot spec (spec-from-line.js) into <reels folder>/_shots/<video id>/<line id>, the folder the 3D adapter hands
// to the engine. Ids are plain names, every folder on the way is looked at with lstat (a link or junction is refused, so nothing is
// ever written outside the reels folder), the real path of the shot folder is checked to be inside the reels folder, and a file is
// only ever a copy of one of the engine's own templates. All checks run before the first folder is made. Errors carry no paths.
//   writeShotSpec({ root, contentId, lineId, specName, spec, files }) -> frozen { projectDir, specFile } (real paths)
import fs from 'node:fs';
import path from 'node:path';
import { invalid } from '../core/errors.js';
import { isInside, normalizeSpecPath, specPathProblem } from './engine-spec.js';

export const SHOTS_FOLDER = '_shots';
const ID = /^[\w-]{1,80}$/;
const SPEC_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.spec\.json$/;
const TEMPLATE_DIR = path.join(import.meta.dirname, 'engine', 'templates');
const TEMPLATES = Object.freeze({ 'hero3d.js': path.join(TEMPLATE_DIR, 'hero3d.js') });
const NOT_ALLOWED = 'That shot cannot be written.';

const refuse = () => invalid(NOT_ALLOWED);

function realRootOf(root) {
  if (typeof root !== 'string' || !root) throw invalid('Reel render is not enabled on this instance.');
  try {
    return fs.realpathSync.native(root);
  } catch {
    throw invalid('The reels folder is not there.');
  }
}

/** Every check that needs no disk, so a refusal leaves no folder behind. */
function checkInput({ contentId, lineId, specName, files }) {
  if (![contentId, lineId].every((id) => typeof id === 'string' && ID.test(id))) throw refuse();
  if (typeof specName !== 'string' || !SPEC_NAME.test(specName)) throw refuse();
  if (!Array.isArray(files)) throw refuse();
  for (const f of files) {
    const named = typeof f?.to === 'string' && specPathProblem(f.to) === null && normalizeSpecPath(f.to) === f.to;
    if (!named || typeof f.template !== 'string' || !Object.hasOwn(TEMPLATES, f.template)) throw refuse();
  }
}

const lstatOrNull = (p) => {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
};

/** Makes the folders one by one under `from`, refusing a link or a file on the way; returns the real path of the last one. */
function ensureFolders(from, parts) {
  let cur = from;
  for (const part of parts) {
    cur = path.join(cur, part);
    const st = lstatOrNull(cur);
    if (!st) fs.mkdirSync(cur);
    else if (st.isSymbolicLink() || !st.isDirectory()) throw refuse();
  }
  const real = fs.realpathSync.native(cur);
  if (real === from || !isInside(from, real)) throw refuse();
  return real;
}

/** Writes a file inside `dir`; a link already standing there is not written through. */
function writeInside(dir, rel, data) {
  const parent = rel.includes('/') ? ensureFolders(dir, rel.split('/').slice(0, -1)) : dir;
  const target = path.join(parent, path.posix.basename(rel));
  if (lstatOrNull(target)?.isSymbolicLink()) throw refuse();
  fs.writeFileSync(target, data);
}

export function writeShotSpec({ root, contentId, lineId, specName, spec, files }) {
  checkInput({ contentId, lineId, specName, files });
  const realRoot = realRootOf(root);
  const projectDir = ensureFolders(realRoot, [SHOTS_FOLDER, contentId, lineId]);
  for (const f of files) writeInside(projectDir, f.to, fs.readFileSync(TEMPLATES[f.template]));
  writeInside(projectDir, specName, JSON.stringify(spec));
  return Object.freeze({ projectDir, specFile: path.join(projectDir, specName) });
}
