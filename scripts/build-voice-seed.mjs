// Builds the voice dictionary seed from the outside reels (read only) and writes it into the app's data folder (git-ignored).
//   node scripts/build-voice-seed.mjs [--reels <folder of reels>] [--out <file inside the data folder>]
// The reels folder is the argument, else <risoWorkDir>/reels from data/local-tools.json: no outside path lives in the code.
// The app imports the seed itself on the first ZONOS voice run (src/voice/dictionary-seed.js); run this again to refresh it.
import fs from 'node:fs';
import path from 'node:path';
import { localTools } from '../src/core/local-tools.js';
import { buildSeed, seedOutPath } from '../src/voice/seed-build.js';

function argOf(name) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] ?? null : null;
}

function main() {
  const work = localTools().risoWorkDir;
  const reels = argOf('--reels') ?? (work ? path.join(work, 'reels') : null);
  if (!reels || !fs.existsSync(reels) || !fs.statSync(reels).isDirectory()) {
    console.error('Name the folder of reels: --reels <folder>, or risoWorkDir in data/local-tools.json.');
    return 1;
  }
  const out = seedOutPath(argOf('--out'));
  const seed = buildSeed(reels);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(seed));
  const s = seed.stats;
  console.log(`Seed written to ${out}`);
  console.log(`reels ${s.reels}, unit files ${s.filesTried}, lines tried ${s.linesTried}, lines aligned ${s.linesAligned}, word pairs ${s.wordsAligned}, keys ${s.uniqueKeys}`);
  return 0;
}

try {
  process.exitCode = main();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
