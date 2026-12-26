// Where he is in the finished presenter picture, for the effects that aim at him. The render knows it only when it made
// his cut-out anyway (studio, out-of-focus room). For a video shown as recorded it is measured here, from a cut-out made
// on this PC for this alone, at the rate the outline is read at, and thrown away.
import fs from 'node:fs';
import path from 'node:path';
import { jobSignal } from '../core/job-context.js';
import { needsHim } from '../footage-fx/registry.js';
import { cutOut } from './matte.js';
import { SAMPLE_FPS, silhouette } from './silhouette.js';

// the camera aims at his eyes, a stamp and a number tag keep off him, a tear runs where his eyes are not
const AIMS_AT_HIM = new Set(['zoom', 'snap', 'push', 'stamp', 'tag', 'tear']);
const NOT_MEASURED = 'effects: your face could not be measured in this video, so the camera aims at the usual place and no stamp or number tag is drawn';

/**
 * `video`: presenter.mp4; `behind`: effects that put something behind him are switched on. -> his shape (silhouette.js), or null when no effect aims at him or it cannot be measured
 * (no cut-out model here, nobody seen): the engine then aims at its usual place, and the log says so.
 */
export async function measureHim(video, effects, { dir, seconds, log, behind = false, cut = cutOut, read = silhouette }) {
  if (!effects.some((e) => AIMS_AT_HIM.has(e.effect) || (behind && needsHim(e.effect)))) return null;
  const matte = path.join(dir, 'footage_matte.mkv');
  try {
    const made = await cut({ video, out: matte, rate: SAMPLE_FPS, label: 'effects: your outline', log });
    const shape = made ? await read(matte, { dir, seconds }) : null;
    if (!shape) log(NOT_MEASURED, null, 'warn');
    return shape;
  } catch (err) {
    if (jobSignal()?.aborted) throw err; // a cancelled job ends here
    log(`${NOT_MEASURED} (${String(err.message).slice(0, 160)})`, null, 'warn');
    return null;
  } finally {
    fs.rmSync(matte, { force: true });
  }
}
