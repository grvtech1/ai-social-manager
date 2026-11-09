// Is the 3D reel engine set up on this PC? One small check for the Settings page (GET /api/engine-reels/status, field missingTools).
// It looks at the resolved engine configuration (src/reels/engine-config.js) and says, by plain id, which program or folder is not there.
// Ids only: a path of this PC never leaves the server. A program the engine looks for by itself when it is not named (Chrome, puppeteer) is
// flagged only when it IS named and the named place does not exist; the app cannot see the engine's own search, so it does not guess.
import fs from 'node:fs';

/** What the engine needs on this PC: a plain id, the config field that names it, and whether the engine finds it itself when it is not named. */
export const ENGINE_NEEDS = Object.freeze([
  Object.freeze({ id: 'chrome', field: 'chromeExe', findsItself: true }),
  Object.freeze({ id: 'puppeteer', field: 'puppeteerDir', findsItself: true }),
  Object.freeze({ id: 'python', field: 'py', findsItself: false }),
  Object.freeze({ id: 'rhubarb', field: 'rhubarb', findsItself: false }),
  Object.freeze({ id: 'rig', field: 'museDir', findsItself: false }),
]);

function there(exists, target) {
  try {
    return Boolean(exists(target));
  } catch {
    return false; // a drive that is gone or a folder that cannot be read is "not there", never an error of the status
  }
}

/** The ids (a new array, in the order of ENGINE_NEEDS) of what is missing. `config` is resolveEngineConfig(); `exists` is a file test (a parameter for tests). */
export function missingEngineTools(config, exists = fs.existsSync) {
  return ENGINE_NEEDS
    .filter(({ field, findsItself }) => {
      const target = config?.[field];
      return target ? !there(exists, target) : !findsItself;
    })
    .map(({ id }) => id);
}
