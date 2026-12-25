// preload.mjs - the preload for the reel engine tests: node --import ./test/engine/preload.mjs --test test/engine/<file>
// 1. the app's private test data folder (test/env.mjs), as for every other test;
// 2. the machine paths the runner tests need but the app does not carry: the Muse presenter rig, the CC0 models and the Bijli scenes that purity.test scans (they stay outside, as in the
//    plan: the app names them per PC). They are taken from the folder named in the Source line of VENDOR.md, and only when
//    the variable is not already set and the file exists. Without the rig the tests that scaffold a reel fail with ENOENT.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../env.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const vendorMd = path.join(here, '..', '..', 'src', 'reels', 'engine', 'VENDOR.md');
const written = fs.existsSync(vendorMd) ? /^Source: (.+)$/m.exec(fs.readFileSync(vendorMd, 'utf8'))?.[1].trim() : null;
const source = written?.startsWith('~/') ? path.join(os.homedir(), written.slice(2)) : written;   // the manifest names the home folder as "~"
if (!process.env.REEL_VENDOR) process.env.REEL_VENDOR = path.join(path.dirname(vendorMd), 'vendor', 'three-r186');   // three.js is in the app's own copy
if (source) {
  const work = path.resolve(source, '..', '..', '..');                    // AI-PopUp-work (runner = <work>/reels/_kit3d/runner)
  const rig = { REEL_MUSE_DIR: path.join(work, 'presenter', 'rig', 'muse'), REEL_MUSE_RIG: path.join(work, 'presenter', 'rig', 'muse-rig.js'),
    REEL_MODELS: path.resolve(source, '..', 'assets', 'models-cc0') };
  const bijliScenes = path.join(work, 'reels', 'ai-bijli', 'scenes');           // purity.test checks these scenes too (upstream default)
  if (!process.env.PURITY_DIRS && fs.existsSync(bijliScenes)) process.env.PURITY_DIRS = bijliScenes;
  for (const [name, file] of Object.entries(rig)) if (!process.env[name] && fs.existsSync(file)) process.env[name] = file;
}
