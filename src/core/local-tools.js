// Programs the app runs on this PC (today: the Piper voice) are named in data/local-tools.json
// (as private as the data folder's Windows permissions).
// They are never set over HTTP: a stolen dashboard session could otherwise point the app at any
// program and have it run. Values stored in the settings before this file existed are ignored.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';

/** Settings paths that the dashboard may not change (PUT /api/settings refuses a new value). */
export const LOCAL_ONLY_SETTINGS = Object.freeze([['production', 'voice', 'piperExe'], ['production', 'voice', 'piperModel']]);

/** The Piper program and model named in data/local-tools.json ('' when the file does not name them). */
export function localTools() {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(path.join(paths.data, 'local-tools.json'), 'utf8'));
  } catch {
    file = {}; // no file, or not valid JSON: Piper is not set up
  }
  const pick = (k) => (typeof file?.[k] === 'string' ? file[k].trim() : '');
  return { piperExe: pick('piperExe'), piperModel: pick('piperModel') };
}
