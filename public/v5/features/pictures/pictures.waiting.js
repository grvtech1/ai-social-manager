// UI3 step 9: how many picture posts wait for him, read once for Home, and the number on the Carousel tab. A read that fails is "none": those pages never break for it.
import { shellState } from '../../core/shell-state.js';
import { loadList } from './pictures.api.js';
import { waitingCount } from './pictures.list.model.js';
import { waitingView } from './pictures.link.view.js';

/** The count (0 when the list cannot be read). Reads with GET only. */
export const readWaiting = async (api) => {
  try { return waitingCount(await loadList(api)); } catch { return 0; }
};

let latest = 0; // an answer that comes after a newer one is not shown

/** The number on the Carousel tab, from a list that was just read. */
export function sayWaiting(rows) {
  latest += 1;
  shellState.patch({ waiting: waitingCount(rows) });
}

/** Reads the list for that number. When it cannot be read the last number stays: posts still wait. */
export async function askWaiting(api) {
  latest += 1;
  const mine = latest;
  try {
    const rows = await loadList(api);
    if (mine === latest) sayWaiting(rows);
  } catch { /* the next screen asks again */ }
}

/** Draws `view(count)` into `slot` once the count is known, unless the page was left meanwhile. Returns the cleanup. */
export function mountWaiting({ slot, api, view = waitingView }) {
  let alive = true;
  readWaiting(api).then((n) => { if (alive && slot) slot.innerHTML = String(view(n)); });
  return () => { alive = false; };
}

/** The link on My videos, drawn again with the count once it is known. */
