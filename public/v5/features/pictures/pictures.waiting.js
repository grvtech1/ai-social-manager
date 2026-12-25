// UI3 step 9: how many picture posts wait for him, read once for Home and My videos. A read that fails is "none": those pages never break for it.
import { loadList } from './pictures.api.js';
import { waitingCount } from './pictures.list.model.js';
import { videosLink, waitingView } from './pictures.link.view.js';

/** The count (0 when the list cannot be read). Reads with GET only. */
export const readWaiting = async (api) => {
  try { return waitingCount(await loadList(api)); } catch { return 0; }
};

/** Draws `view(count)` into `slot` once the count is known, unless the page was left meanwhile. Returns the cleanup. */
export function mountWaiting({ slot, api, view = waitingView }) {
  let alive = true;
  readWaiting(api).then((n) => { if (alive && slot) slot.innerHTML = String(view(n)); });
  return () => { alive = false; };
}

/** The link on My videos, drawn again with the count once it is known. */
export const mountVideosLink = ({ slot, api }) => mountWaiting({ slot, api, view: videosLink });
