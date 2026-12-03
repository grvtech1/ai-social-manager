// Riso render outputs live in the riso scratch folder. Steps store them RELATIVE to that folder
// (forward slashes: no drive letter, no user folder in the DB or the API), and every reader resolves
// them back through fromScratchRel, which refuses anything that would leave the folder.
import path from 'node:path';

const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The riso scratch base folder from local tools (same rule the render job has always used). */
export function risoScratchBase(tools) {
  if (tools.risoScratchDir) return tools.risoScratchDir;
  return tools.risoWorkDir ? path.join(tools.risoWorkDir, '..', 'riso-scratch') : '';
}

/** abs path inside base -> 'a/b/c'. Throws if it is not strictly inside base. */
export function toScratchRel(base, abs) {
  if (!base) throw new Error('The riso scratch folder is not set.');
  const rel = path.relative(path.resolve(base), path.resolve(abs));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Render output is outside the riso scratch folder.');
  return rel.split(path.sep).join('/');
}

/** 'a/b/c' -> abs path inside base. Every segment must be a plain name (no '..', '.', drive, slash tricks). */
export function fromScratchRel(base, rel) {
  if (!base) throw new Error('The riso scratch folder is not set.');
  if (typeof rel !== 'string' || !rel) throw new Error('No riso scratch path recorded.');
  const parts = rel.split('/');
  if (!parts.every((p) => SEGMENT_RE.test(p) && p !== '..' && !p.includes('\\'))) {
    throw new Error('Riso scratch path is not valid.');
  }
  const abs = path.resolve(base, ...parts);
  const back = path.relative(path.resolve(base), abs);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) throw new Error('Riso scratch path leaves the scratch folder.');
  return abs;
}
