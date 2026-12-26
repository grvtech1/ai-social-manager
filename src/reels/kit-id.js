// The identity of the 3D kit this app runs: the digest of its code files' lines in its own file list (engine/VENDOR.md, the "engine" manifest, which
// test/engine-vendor-drift.test.js keeps equal to the files). 12 hex, or null when the list cannot be read: never a guess.
import fs from 'node:fs';
import path from 'node:path';
import { sha256 } from '../core/util.js';

const VENDOR_MD = path.join(import.meta.dirname, 'engine', 'VENDOR.md');
const BLOCK = /<!-- manifest:engine -->\r?\n([\s\S]*?)<!-- \/manifest:engine -->/;

function read(file) {
  try {
    const lines = (BLOCK.exec(fs.readFileSync(file, 'utf8'))?.[1] ?? '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.endsWith('.md')); // a change of its documents is not another kit
    return lines.length ? sha256(lines.join('\n')).slice(0, 12) : null;
  } catch {
    return null;
  }
}

let own;
export const kitId = (file = VENDOR_MD) => (file === VENDOR_MD ? (own === undefined ? (own = read(file)) : own) : read(file));
