// What the cut-out makes is kept on this computer, a folder for each key: a key is everything that shapes the files in it.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { paths } from '../../config.js';
import { canonicalJson, newId, sha256 } from '../../core/util.js';

const MOST_BYTES = 600 * 1024 ** 2; // about forty effects
const HALF = '.part-'; // a folder that is still being written
const DAY = 86_400_000;
export const cutOutDir = () => path.join(paths.data, 'cache', 'cutout');
const gone = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** The least recently used folders out, and what a crash left half written. */
export function pruneCutOuts({ root = cutOutDir(), maxBytes = MOST_BYTES, now = Date.now() } = {}) {
  if (!fs.existsSync(root)) return;
  const entries = fs.readdirSync(root).map((name) => {
    const dir = path.join(root, name);
    const files = fs.readdirSync(dir).map((f) => fs.statSync(path.join(dir, f)));
    return { dir, half: name.includes(HALF), used: Math.max(fs.statSync(dir).mtimeMs, ...files.map((f) => f.mtimeMs)), bytes: files.reduce((sum, f) => sum + f.size, 0) };
  });
  entries.filter((e) => e.half && now - e.used > DAY).forEach((e) => gone(e.dir));
  let total = 0;
  entries.filter((e) => !e.half).sort((a, b) => b.used - a.used).forEach((e, i) => { total += e.bytes; if (i && total > maxBytes) gone(e.dir); });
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

/**
 * The folder for `key` and its facts. make(dir) writes the files into a folder of its own and returns the facts; the
 * folder gets its name only when all of it is there, and is removed when make() throws. -> { dir, facts, again: it was kept }
 */
export async function keptFor(key, make, { root = cutOutDir() } = {}) {
  const dir = path.join(root, sha256(canonicalJson(key)).slice(0, 32));
  const facts = path.join(dir, 'facts.json');
  if (fs.existsSync(facts)) {
    const now = new Date();
    fs.utimesSync(facts, now, now);
    return { dir, facts: JSON.parse(fs.readFileSync(facts, 'utf8')), again: true };
  }
  gone(dir);
  const half = path.join(root, `${newId('cut')}${HALF}`);
  fs.mkdirSync(half, { recursive: true });
  try {
    const made = await make(half);
    fs.writeFileSync(path.join(half, 'facts.json'), JSON.stringify(made));
    await named(half, dir);
    pruneCutOuts({ root });
    return { dir, facts: made, again: false };
  } catch (error) {
    gone(half);
    throw error;
  }
}
