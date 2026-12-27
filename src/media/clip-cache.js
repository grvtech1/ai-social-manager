// Page and motion clips kept between renders (AI Edit plan, stage 6: only what changed is made
// again). A clip is keyed by everything that shapes its pixels and sounds — its kind's version, its
// spec, the captured page, the spoken word times, its length, frame and colours — so a re-render
// after a change to one point draws only that point's clip; the others are copied from the cache.
// The cache keeps the newest clips only; a broken entry is simply made again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';

const MAX_CLIPS = 120;

const dir = () => path.join(paths.media, 'clip-cache');
const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);

/**
 * The cache key of a clip: the sha256 of its inputs (key order does not matter) and of the colours clips are drawn in:
 * one kept from before 27 Dec holds BT.601 numbers without a tag, and is drawn again.
 */
export const clipKey = (inputs) => crypto.createHash('sha256').update(JSON.stringify(stable({ ...inputs, colour: 'bt709' }))).digest('hex');

/** Oldest clips out once the cache holds more than MAX_CLIPS (their notes go with them). */
function prune() {
  const files = fs.readdirSync(dir()).filter((f) => f.endsWith('.mp4')).map((f) => ({ f, t: fs.statSync(path.join(dir(), f)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { f } of files.slice(MAX_CLIPS)) {
    fs.rmSync(path.join(dir(), f), { force: true });
    fs.rmSync(path.join(dir(), `${f}.json`), { force: true });
  }
}

/**
 * The clip for `inputs` at `file`: copied from the cache when it was made before, else made by
 * `make()` (which writes `file` and returns { file, ...facts }) and kept. Returns make()'s result
 * (with `cached: true` when copied).
 */
export async function cachedClip({ inputs, file, make }) {
  const key = clipKey(inputs);
  const hit = path.join(dir(), `${key}.mp4`);
  const facts = `${hit}.json`;
  try {
    if (fs.existsSync(hit) && fs.existsSync(facts)) {
      const saved = JSON.parse(fs.readFileSync(facts, 'utf8'));
      fs.copyFileSync(hit, file);
      const now = new Date();
      fs.utimesSync(hit, now, now); // used: newest again
      return { ...saved, file, cached: true };
    }
  } catch {
    // a broken entry: made again below
  }
  const made = await make();
  try {
    fs.mkdirSync(dir(), { recursive: true });
    const { file: _f, ...rest } = made;
    fs.copyFileSync(made.file, `${hit}.part`);
    fs.renameSync(`${hit}.part`, hit);
    fs.writeFileSync(facts, JSON.stringify(rest));
    prune();
  } catch {
    fs.rmSync(`${hit}.part`, { force: true }); // keeping it is a speed-up, never a reason to fail
  }
  return made;
}
