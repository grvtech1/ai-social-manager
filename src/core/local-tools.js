// Programs the app runs on this PC (today: the Piper voice) are named in data/local-tools.json,
// which only someone at this PC can edit. They are never set over HTTP: a stolen dashboard
// session could otherwise point the app at any program and have it run.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';

/** Settings paths that the dashboard may not change (PUT /api/settings refuses a new value). */
export const LOCAL_ONLY_SETTINGS = Object.freeze([['production', 'voice', 'piperExe'], ['production', 'voice', 'piperModel']]);

/**
 * The Piper program and model to run: from data/local-tools.json when it names them, else the
 * values stored before this file existed (they can no longer be changed from the dashboard).
 */
export function localTools(voice) {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(path.join(paths.data, 'local-tools.json'), 'utf8'));
  } catch {
    file = {}; // no file, or not valid JSON: the stored values apply
  }
  const pick = (k) => (typeof file?.[k] === 'string' && file[k].trim() ? file[k].trim() : voice[k]);
  return { piperExe: pick('piperExe'), piperModel: pick('piperModel') };
}
