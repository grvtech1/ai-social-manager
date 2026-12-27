// What a drawn part is kept by in the store of the render stages (stage-cache.js): everything that changes its pictures.
// The store adds the app's media code and the FFmpeg build to it. A value here that names a file is keyed by its content.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { covers, sourceFrame } from '../footage-fx/frames.js';
import { ENGINE_VERSION } from '../footage-fx/version.js';
import { canonicalJson } from '../core/util.js';
import { browserCandidates } from './cdp.js';
import { framesHash } from './footage-render-frames.js';

/**
 * The browser draws the page and the letters, and an update may shade an edge another way. Every installed one counts:
 * when the first does not start, the next one draws.
 */
const drawingBrowsers = () => browserCandidates().map((at) => {
  const { size, mtimeMs } = fs.statSync(at);
  return { bytes: size, changed: mtimeMs };
});

/**
 * `inputs`, `size`: the videos of the part, as the host opens them; `him`: his cut-out, or null; `software`: drawn without
 * the graphics chip; `files.pages`: the page pictures by name; `font`: the lettering file. Throws when a picture cannot be read.
 */
export async function partKey({ part, inputs, size, files, him, software, font }) {
  // a frame under a page shows nothing of the video or of him
  const shown = [...Array(part.frames).keys()].filter((k) => !covers(part.scene, k));
  const framesOf = (role) => shown.map((k) => sourceFrame(part, role, k));
  const pictures = {};
  for (const { key, file } of shown.length ? inputs : []) {
    const all = framesOf(key);
    const first = Math.min(...all);
    pictures[key] = await framesHash(file, { first, count: Math.max(...all) - first + 1 });
  }
  let cutOut = null;
  if (him) {
    const hash = createHash('sha256').update(him.wall);
    for (const n of new Set(part.inputs.him.frames === 'part' ? framesOf('a') : [part.inputs.him.frames[0]])) hash.update(him.at(n));
    cutOut = hash.digest('hex');
  }
  return {
    engine: ENGINE_VERSION,
    browsers: drawingBrowsers(),
    software,
    size,
    part: canonicalJson(part), // as one string, so no word of the plan is taken for the name of a file
    page: part.inputs.page ? files.pages?.[part.inputs.page.ref] : null,
    font,
    pictures,
    cutOut,
  };
}
