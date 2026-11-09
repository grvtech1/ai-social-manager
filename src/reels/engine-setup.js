// Is the 3D reel engine set up on this PC? One small check for the Settings page (GET /api/engine-reels/status, field missingTools).
// It looks at the resolved engine configuration (src/reels/engine-config.js) and says, by plain id, which program or folder is not there.
// Ids only: a path of this PC never leaves the server. A program the engine looks for by itself when it is not named (Chrome, puppeteer) is
// asked of the engine's own search (`discover`, the same findChrome / findPuppeteer the engine uses); if that search cannot be run it is not guessed.
import fs from 'node:fs';

const need = (id, fields, findsItself) => Object.freeze({ id, fields: Object.freeze(fields), findsItself });

/** What the engine needs on this PC: a plain id, the config fields that name it (all must be there), and whether the engine finds it itself when it is not named. */
export const ENGINE_NEEDS = Object.freeze([
  need('chrome', ['chromeExe'], true),
  need('puppeteer', ['puppeteerDir'], true),
  need('python', ['py'], false),
  need('rhubarb', ['rhubarb'], false),
  need('rig', ['museDir', 'museRig'], false), // the rig folder and its script (muse-rig.js, which the app looks for beside the folder)
]);

function there(exists, target) {
  try {
    return Boolean(exists(target));
  } catch {
    return false; // a drive that is gone or a folder that cannot be read is "not there", never an error of the status
  }
}

/** The ids (a new array, in the order of ENGINE_NEEDS) of what is missing. `config` is resolveEngineConfig(); `exists` is a file test (a parameter for tests). */
export function missingEngineTools(config, exists = fs.existsSync, discover = null) {
  return ENGINE_NEEDS
    .filter(({ id, fields, findsItself }) => fields.some((field) => {
      const target = config?.[field];
      if (target) return !there(exists, target);
      if (!findsItself) return true;
      return typeof discover?.[id] === 'function' ? !there(discover[id], undefined) : false; // the engine's own search, when we can run it
    }))
    .map(({ id }) => id);
}

/** The engine's own search for what it finds itself, or null when it cannot be loaded (then nothing is guessed). Loaded once, on first use:
 * lib/paths.mjs reads the engine settings when it loads, and a broken settings file must never stop the app from starting. */
let discoverLoad = null;
export function engineDiscover(load = () => import('./engine/lib/paths.mjs')) {
  discoverLoad ??= load().then(
    (m) => Object.freeze({ chrome: () => m.findChrome(), puppeteer: () => m.findPuppeteer() }),
    () => null,
  );
  return discoverLoad;
}
