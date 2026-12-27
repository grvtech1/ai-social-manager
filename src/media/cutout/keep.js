// What the cut-out makes is kept on this computer, a folder for each key: a key is everything that shapes the files in it.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { paths } from '../../config.js';
import { canonicalJson, newId, sha256 } from '../../core/util.js';

const MOST_BYTES = 600 * 1024 ** 2; // about forty effects
const LEAST_FREE = 500 * 1024 ** 2; // on the disk before anything is made
const HALF = '.part-'; // a folder that is still being written
const FACTS = 'facts.json'; // written last: { facts, files: { name: bytes } }
const DAY = 86_400_000;
export const NO_ROOM = 'This computer has less than 500 MB of free space, too little to cut you out of the picture. Free some space, then make the video again.';
export const cutOutDir = () => path.join(paths.data, 'cache', 'cutout');
const gone = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** The files of a folder and their sizes. */
const filesOf = (dir) => fs.readdirSync(dir).map((name) => {
  const { size, mtimeMs } = fs.statSync(path.join(dir, name));
  return { name, size, mtimeMs };
});

/** The least recently used folders out, and what a crash left half written. */
export async function pruneCutOuts({ root = cutOutDir(), maxBytes = MOST_BYTES, now = Date.now() } = {}) {
  if (!fs.existsSync(root)) return;
  const entries = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map(({ name }) => {
    const dir = path.join(root, name);
    const files = filesOf(dir);
    return { dir, half: name.includes(HALF), used: Math.max(fs.statSync(dir).mtimeMs, ...files.map((f) => f.mtimeMs)), bytes: files.reduce((sum, f) => sum + f.size, 0) };
  });
  const [left, whole] = [entries.filter((e) => e.half), entries.filter((e) => !e.half).sort((a, b) => b.used - a.used)];
  for (const e of left.filter((h) => now - h.used > DAY)) await gone(e.dir);
  let total = left.filter((h) => now - h.used <= DAY).reduce((sum, h) => sum + h.bytes, 0);
  for (const [i, e] of whole.entries()) {
    total += e.bytes;
    if (i && total > maxBytes) await gone(e.dir);
  }
}

/** Windows may hold a folder for a moment (a virus scanner reads the new files). */
async function named(half, dir) {
  for (let left = 10; ; left -= 1) {
    try {
      return fs.renameSync(half, dir);
    } catch (error) {
      if (fs.existsSync(dir)) return gone(half); // made by another render in the meantime
      if (!left) throw error;
      await sleep(200);
    }
  }
}

/** The facts of a kept folder; null when it is not there or damaged (the power went while it was written). */
function factsOf(dir) {
  try {
    const { facts, files } = JSON.parse(fs.readFileSync(path.join(dir, FACTS), 'utf8'));
    return Object.entries(files).every(([name, bytes]) => fs.statSync(path.join(dir, name)).size === bytes) ? facts : null;
  } catch {
    return null; // made again
  }
}

const dirOf = (root, key) => path.join(root, sha256(canonicalJson(key)).slice(0, 32));
/** The facts kept for `key`, or null: nothing is made and nothing is marked as used. */
export const keptFacts = (key, root) => factsOf(dirOf(root, key));

/**
 * The folder for `key` and its facts. make(dir) writes the files into a folder of its own and returns the facts; the
 * folder gets its name only when all of it is there, and is removed when make() throws. -> { dir, facts, again: it was
 * kept }. An error with a `refusal` is one to tell him in a sentence. statfs, prune: for tests.
 */
export async function keptFor(key, make, { root = cutOutDir(), log = () => {}, statfs = fs.statfsSync, prune = pruneCutOuts } = {}) {
  const dir = dirOf(root, key);
  const kept = factsOf(dir);
  if (kept) {
    const now = new Date();
    fs.utimesSync(path.join(dir, FACTS), now, now);
    return { dir, facts: kept, again: true };
  }
  await gone(dir);
  fs.mkdirSync(root, { recursive: true });
  const { bavail, bsize } = statfs(root);
  if (bavail * bsize < LEAST_FREE) throw Object.assign(new Error(`only ${Math.round((bavail * bsize) / 1024 ** 2)} MB free`), { refusal: { failed: NO_ROOM } });
  const half = path.join(root, `${newId('cut')}${HALF}`);
  fs.mkdirSync(half);
  try {
    const facts = await make(half);
    fs.writeFileSync(path.join(half, FACTS), JSON.stringify({ facts, files: Object.fromEntries(filesOf(half).map((f) => [f.name, f.size])) }));
    await named(half, dir);
    await prune({ root }).catch((error) => log(`cut-outs: tidying up did not work (${error.message})`, null, 'warn'));
    return { dir, facts, again: false };
  } catch (error) {
    await gone(half);
    throw error;
  }
}
