// The job side of a finished reel (src/content/finished-reel.js): the new version gets exactly the render its job names, never another
// one and never an app render in its place.
import { assertReelFile } from '../content/finished-reel.js';
import { getItem } from '../content/store.js';
import { transition } from '../content/states.js';
import { conflict } from '../core/errors.js';
import { LOCKED_STATES } from './locked-states.js';
import { copyRender } from './render.js';

/** File `reel`'s video as `version`'s own render, as a metadata-only edit of the app's own videos does: { renderId, reused }. */
export function copyFinishedReel(db, { contentId, version, reel, log = () => {} }) {
  const { state } = getItem(db, contentId);
  if (LOCKED_STATES.has(state)) throw conflict(`Rendering is locked while content is "${state}"`, 'Edit the script (creating a new version) to change an approved video.');
  assertReelFile(reel);
  log('a finished video: keeping its file (only the words around it changed)');
  const renderId = copyRender(db, reel, version.id);
  if (state !== 'rendered') transition(db, contentId, 'rendered', { reason: `Finished video kept for v${version.version_no}` });
  return { renderId, reused: true };
}
