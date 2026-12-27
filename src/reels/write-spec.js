// P1D D7: writes a one-shot spec (spec-from-line.js) into <reels folder>/_shots/<video id>/<line id>, the folder the 3D adapter hands
// to the engine. Ids are plain names, every folder on the way is looked at with lstat (a link or junction is refused, so nothing is
// ever written outside the reels folder), the real path of the shot folder is checked to be inside the reels folder, and a file is
// only ever a copy of one of the engine's own templates. All checks run before the first folder is made. Errors carry no paths.
//   writeShotSpec({ root, contentId, lineId, specName, spec, files, crop?, templateDir? }) -> frozen { projectDir, specFile } (real paths)
// A file { to: 'crops/<name>.png', crop: true } is the verified picture of a page (`crop`, the bytes of a PNG, at most CROP_MAX_BYTES). `templateDir` is the engine's templates folder (tests give their own).
// A template the folder does not have (the gauge and the comparison, until the engine copy has the kit's) is refused like any other name: nothing is written.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError, invalid } from '../core/errors.js';
import { RESERVED, isInside, normalizeSpecPath, specPathProblem } from './engine-spec.js';

export const SHOTS_FOLDER = '_shots';
const ID = /^[\w-]{1,80}$/;
const SPEC_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.spec\.json$/;
const TEMPLATE_DIR = path.join(import.meta.dirname, 'engine', 'templates');
const TEMPLATES = Object.freeze(['hero3d.js', 'repair3d.js', 'gauge3d.js', 'compare3d.js', 'model3d.js']);
export const CROP_MAX_BYTES = 5 * 1024 * 1024;
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CROP_NAME = /^crops\/[\w-]{1,80}\.png$/;
const NOT_ALLOWED = 'That shot cannot be written.';
const WRITE_FAILED = 'The shot could not be written.';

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
function checkInput({ contentId, lineId, specName, files, crop, templateDir }) {
  if (![contentId, lineId].every((id) => typeof id === 'string' && ID.test(id) && !RESERVED.test(id))) throw refuse(); // nul, con, com1 ... name a device on Windows
  if (typeof specName !== 'string' || !SPEC_NAME.test(specName)) throw refuse();
  if (!Array.isArray(files)) throw refuse();
  for (const f of files) {
    const named = typeof f?.to === 'string' && specPathProblem(f.to) === null && normalizeSpecPath(f.to) === f.to;
    if (!named) throw refuse();
    if (f.crop === true) {
      const picture = Buffer.isBuffer(crop) && crop.length <= CROP_MAX_BYTES && crop.subarray(0, PNG_START.length).equals(PNG_START);
      if (f.template !== undefined || !CROP_NAME.test(f.to) || !picture) throw refuse();
    } else if (typeof f.template !== 'string' || !TEMPLATES.includes(f.template) || !fs.existsSync(path.join(templateDir, f.template)) || (OBJECT_TEMPLATES.includes(f.template) && !objectTemplatesThere(templateDir))) throw refuse();
  }
}

/** The files of the kit's gauge and comparison that the engine copy needs: the two templates and the rules (lib/) that lint them. */
const OBJECT_FILES = Object.freeze(['gauge3d.js', 'compare3d.js', '../lib/object-stop.mjs', '../lib/source-numbers.mjs']);
const OBJECT_TEMPLATES = Object.freeze(['gauge3d.js', 'compare3d.js']);

/** True when the engine copy has all of them (it has not until the kit is merged and the copy is made again): a template alone would be linted by an engine that does not know it. */
export const objectTemplatesThere = (templateDir = TEMPLATE_DIR) => OBJECT_FILES.every((name) => fs.existsSync(path.join(templateDir, name)));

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

/**
 * Writes a file inside `dir` under a temporary name in the same folder, then renames it over the target. The rename replaces what stands
 * there (a hard link, a link, a file someone put there) instead of writing through it. A failed write leaves no temporary file.
 */
function writeInside(dir, rel, data) {
  const parent = rel.includes('/') ? ensureFolders(dir, rel.split('/').slice(0, -1)) : dir;
  const target = path.join(parent, path.posix.basename(rel));
  const temp = path.join(parent, `.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temp, data, { flag: 'wx' });
    fs.renameSync(temp, target);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    throw err;
  }
}

export function writeShotSpec({ root, contentId, lineId, specName, spec, files, crop, templateDir = TEMPLATE_DIR }) {
  checkInput({ contentId, lineId, specName, files, crop, templateDir });
  const realRoot = realRootOf(root);
  try {
    const projectDir = ensureFolders(realRoot, [SHOTS_FOLDER, contentId, lineId]);
    for (const f of files) writeInside(projectDir, f.to, f.crop === true ? crop : fs.readFileSync(path.join(templateDir, f.template)));
    writeInside(projectDir, specName, JSON.stringify(spec));
    return Object.freeze({ projectDir, specFile: path.join(projectDir, specName) });
  } catch (err) {
    throw err instanceof AppError ? err : invalid(WRITE_FAILED); // a raw file system error names paths: plain words only
  }
}
