// specpaths.mjs - the spec path sanitizer (F2). The spec is written by agents = untrusted input, and this is the boundary: every path field must be relative,
// free of Windows tricks, inside the spec folder, and (when it exists) still inside after junctions and links are resolved.
// checkSpecPaths(S) -> [{ field, path, reason }], one entry per bad field (the first problem found). S needs only { dir, raw }.
import fs from 'node:fs';
import path from 'node:path';

const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

/** true when f is root itself or below it: separator-aware (so "reel-evil" is not inside "reel"), case-insensitive on Windows */
export function isInside(root, f) {
  const r = fold(path.resolve(root)), x = fold(path.resolve(f));
  return x === r || x.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const ABSOLUTE = /^([A-Za-z]:|[\\/])/;
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const OBJECT_FIELDS = ['scenes', 'assets', 'audio', 'mouth'];       // fix round 1 (Opus H1): a list in one of these used to hide its paths from the checks below while every reader still walked it

/** what is wrong with the text of one path, without touching the disk; null when it is fine */
function textProblem(p) {
  if (typeof p !== 'string') return 'not a path (a string is required)';
  if (p.includes('\0')) return 'contains a NUL byte';
  if (/^[\\/]{2}/.test(p)) return 'a UNC path (must be relative to the spec folder)';
  if (/^[\\/]/.test(p)) return 'starts with a slash: an absolute path (must be relative to the spec folder)';
  if (/^[A-Za-z]:/.test(p)) return 'has a drive letter: an absolute path (must be relative to the spec folder)';
  if (p.includes(':')) return 'contains ":" (a drive or an NTFS alternate data stream)';
  for (const seg of p.split(/[\\/]/)) {
    if (seg === '' || seg === '.' || seg === '..') continue;
    if (/[. ]$/.test(seg)) return `the part "${seg}" ends in a dot or a space (Windows drops it, so it names another file)`;
    if (RESERVED.test(seg)) return `"${seg}" is a reserved Windows device name`;
  }
  return null;
}

const realOf = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

/** the real (junction- and link-resolved) place of f, looked up on the nearest part that exists, must be inside the real folder */
function linkProblem(dirReal, f) {
  let cur = f;
  for (;;) {
    try { fs.lstatSync(cur); break; } catch { const up = path.dirname(cur); if (up === cur) return null; cur = up; }
  }
  let real;
  try { real = fs.realpathSync.native(cur); } catch { return 'a link that does not resolve'; }
  return isInside(dirReal, real) ? null : `a junction or link leads outside the folder (real path ${real})`;
}

/** why f is not inside root (by its text, or after links are resolved), or null when it is inside. The one containment rule of the sanitizer and the server. */
export const outsideReason = (root, f) => (!isInside(root, f) ? 'resolves outside the spec folder' : linkProblem(realOf(root), f));

const SCRATCH_REASON = 'an absolute path: scratch is a machine setting; set it in the settings file, with REEL_SCRATCH, or with --scratch';

function pathFields(raw) {
  const out = [], add = (field, v) => { if (v !== undefined && v !== null && v !== '') out.push([field, v]); };
  add('timeline', raw.timeline); add('sources', raw.sources);
  if (isObject(raw.audio)) { add('audio.voice', raw.audio.voice); add('audio.mix', raw.audio.mix); }
  if (isObject(raw.mouth)) { add('mouth.vo', raw.mouth.vo); add('mouth.schedule', raw.mouth.schedule); }
  if (isObject(raw.scenes)) for (const [k, v] of Object.entries(raw.scenes)) add(`scenes.${k}`, v);
  if (isObject(raw.assets)) for (const [k, v] of Object.entries(raw.assets)) add(`assets.${k}`, v);
  add('scratch', raw.scratch);
  return out;
}

export function checkSpecPaths(S) {
  const dir = path.resolve(S.dir), issues = [], raw = S.raw || {};
  for (const k of OBJECT_FIELDS) {
    if (raw[k] !== undefined && raw[k] !== null && !isObject(raw[k])) issues.push({ field: k, path: JSON.stringify(raw[k]).slice(0, 200), reason: 'must be a JSON object ({"name": "path"}), not a list or a single value: its paths cannot be checked otherwise' });
  }
  for (const [field, p] of pathFields(raw)) {
    let reason = field === 'scratch' && typeof p === 'string' && ABSOLUTE.test(p) ? SCRATCH_REASON : textProblem(p);
    if (!reason) reason = outsideReason(dir, path.resolve(dir, p));
    if (reason) issues.push({ field, path: typeof p === 'string' ? p : JSON.stringify(p), reason });
  }
  return issues;
}

export const formatIssue = (i) => `${i.field} = ${JSON.stringify(i.path)}: ${i.reason}`;
