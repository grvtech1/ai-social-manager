// Where the app may delete: only inside its own folders. A path stored in the database (which a
// restored backup can bring in) is never trusted on its own.
import path from 'node:path';

/**
 * True for a network share or device path (\\host\share, //host/share, \\?\UNC\..., \\.\...). Such a value from the
 * database is refused before any disk call: opening it makes Windows send the login hash to that host.
 * Fails closed: a stored value that is not text (node:sqlite returns a BLOB as a Uint8Array, and fs opens one) is
 * refused too. null/undefined/'' are "no file" and left to the caller's own missing-file check.
 */
export function isNetworkPath(file) {
  if (file === null || file === undefined) return false;
  if (typeof file !== 'string') return true;
  return /^[\\/]{2}/.test(file);
}

/** True when `file` resolves to something inside `root` (never `root` itself). */
export function insideDir(root, file) {
  const base = path.resolve(root);
  const target = path.resolve(String(file ?? ''));
  return target !== base && target.toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`);
}
