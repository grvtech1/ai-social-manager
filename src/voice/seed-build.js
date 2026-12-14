// Builds the dictionary seed from the outside reels: each reel's Roman script lines (research/script*.md, "3. text") against
// the Hindi-letters units that voiced them (voice/job-inputs/units*.json, voice/units.json). A line is paired word by word
// only when both sides have the same number of words. Read only: the reels folder is never written. The result holds
// word pairs and counts, no script text, and is written only inside the data folder (git-ignored).
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError } from '../core/errors.js';
import { insideDir } from '../core/safe-paths.js';
import { scriptWords, splitWord } from './dictionary.js';
import { numberWord } from './numbers-hi.js';

export const SEED_NAME = 'voice-dictionary-seed.json';
const DANDA = /[।॥]/g;
// Both sides are cut into words the way the lookup does it (dictionary.js), so a key here is a key there.
const romWords = (t) => scriptWords(t).map(({ key }) => key);
const devWords = (t) => scriptWords(String(t ?? '').replace(DANDA, '')).map(({ word }) => splitWord(word).core);
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const listDir = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

/** The real path of `p` (links followed); the part that is not there yet is added back. */
function realish(p) {
  const rest = [];
  let cur = path.resolve(p);
  while (!fs.existsSync(cur) && path.dirname(cur) !== cur) { rest.unshift(path.basename(cur)); cur = path.dirname(cur); }
  return path.join(fs.realpathSync.native(cur), ...rest);
}

/**
 * Where the seed is written: the data folder's own file by default; any other path must be inside the data folder.
 * Checked on real paths (a folder that is a link out of the data folder is refused), and an existing file must be a plain
 * file with one name: a link, or a hard link shared with another name, could write somewhere else.
 */
export function seedOutPath(out = null) {
  const wanted = out ? path.resolve(out) : path.join(paths.data, SEED_NAME);
  const real = path.join(realish(path.dirname(wanted)), path.basename(wanted));
  if (!insideDir(realish(paths.data), real)) throw new AppError('seed_out', 'The seed is written only inside the data folder');
  const have = fs.lstatSync(wanted, { throwIfNoEntry: false });
  if (have && (have.isSymbolicLink() || !have.isFile() || have.nlink > 1)) throw new AppError('seed_out', 'The seed file must be a plain file, not a link');
  return wanted;
}

const unitFilesOf = (dir) => {
  const inputs = path.join(dir, 'voice', 'job-inputs');
  const named = listDir(inputs).filter((f) => /^units.*\.json$/.test(f)).map((f) => path.join(inputs, f));
  return [...named, ...['units.json', 'units_v1.json'].map((f) => path.join(dir, 'voice', f)).filter((f) => fs.existsSync(f))];
};

/** The numbered lines of each script file of a reel: [Map(lineNumber -> text)]. */
const scriptLinesOf = (dir) => listDir(path.join(dir, 'research'))
  .filter((f) => /^script.*\.md$/.test(f) && !/before/.test(f))
  .map((f) => {
    const lines = new Map();
    for (const line of fs.readFileSync(path.join(dir, 'research', f), 'utf8').split(/\r?\n/)) {
      const m = /^(\d+)\.\s+(.*\S)\s*$/.exec(line);
      if (m) lines.set(Number(m[1]), m[2]);
    }
    return lines;
  });

/** Units of one file grouped by the script line they say (alternative takes, with a letter after the id, are skipped). */
function byLine(units) {
  const grouped = new Map();
  for (const u of units) {
    if (!Array.isArray(u.lines) || u.lines.length !== 1 || /[a-z]$/i.test(u.id)) continue;
    grouped.set(u.lines[0], [...(grouped.get(u.lines[0]) ?? []), u.text]);
  }
  return grouped;
}

/** { stats, pairs: [{ rom, devs: [[dev, count]] }] } from every reel under `reelsDir`. */
export function buildSeed(reelsDir) {
  const stats = { reels: 0, filesTried: 0, linesTried: 0, linesAligned: 0, wordsAligned: 0 };
  const pairs = new Map();
  const add = (rom, dev) => {
    if (numberWord(rom)) return; // 0 to 100 come from the fixed table, never from the seed
    const key = rom;
    const counts = pairs.get(key) ?? new Map();
    counts.set(dev, (counts.get(dev) ?? 0) + 1);
    pairs.set(key, counts);
  };
  const seen = new Set();
  for (const name of listDir(reelsDir)) {
    const dir = path.join(reelsDir, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    stats.reels += 1;
    const scripts = scriptLinesOf(dir);
    for (const file of unitFilesOf(dir)) {
      if (seen.has(path.resolve(file))) continue;
      seen.add(path.resolve(file));
      stats.filesTried += 1;
      const j = readJson(file);
      const units = Array.isArray(j) ? j : j?.units;
      if (!Array.isArray(units)) continue;
      for (const [n, texts] of byLine(units)) {
        const romLine = scripts.map((m) => m.get(n)).find(Boolean);
        if (!romLine) continue;
        stats.linesTried += 1;
        const rom = romWords(romLine);
        const dev = devWords(texts.join(' '));
        if (rom.length !== dev.length) continue;
        stats.linesAligned += 1;
        stats.wordsAligned += rom.length;
        rom.forEach((r, i) => add(r, dev[i]));
      }
    }
  }
  return {
    stats: { ...stats, uniqueKeys: pairs.size },
    pairs: [...pairs].map(([rom, counts]) => ({ rom, devs: [...counts].sort((a, b) => b[1] - a[1]) })),
  };
}
