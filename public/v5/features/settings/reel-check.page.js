// The wiring of the 3D engine's check card. It reads only (one GET), when the Reel engine group is opened and on "Check again". The route
// is laptop only: a phone is told so and nothing is asked. A card that is there keeps its button and its live line: only their words and
// the list change, so focus stays on the button and a screen reader hears the answer.
import { readReel, REEL_STATUS_PATH } from './reel-check.model.js';
import { reelCheckParts, reelCheckView } from './reel-check.view.js';

/** deps: view, request(method, path), listen(type, fn) on the view, isAlive(), phone(). Returns { show, redraw }. */
export function mountReelCheck({ view, request, listen, isAlive, phone }) {
  let state = Object.freeze({ status: 'idle', data: null });
  let reading = false;

  function paint() {
    const slot = view.querySelector('[data-slot="reel-check"]');
    if (!slot || !isAlive()) return;
    const button = slot.querySelector('[data-reel]');
    if (phone() || !button) { slot.innerHTML = String(reelCheckView(phone() ? { status: 'phone' } : state)); return; }
    const { said, list, busy } = reelCheckParts(state);
    slot.querySelector('[data-reel-said]').textContent = said;
    slot.querySelector('[data-reel-list]').innerHTML = String(list);
    for (const name of ['aria-disabled', 'aria-busy']) { if (busy) button.setAttribute(name, 'true'); else button.removeAttribute(name); }
  }

  async function show() {
    if (phone() || reading) { paint(); return; }
    reading = true;
    state = Object.freeze({ status: 'loading', data: state.data }); // the list that was there stays while it reads
    paint();
    try {
      state = Object.freeze({ status: 'ready', data: readReel(await request('GET', REEL_STATUS_PATH)) });
    } catch {
      state = Object.freeze({ status: 'failed', data: null });
    }
    reading = false;
    paint();
  }

  listen('click', (ev) => { if (ev.target?.closest?.('[data-reel]')) show(); });
  return Object.freeze({ show, redraw: paint });
}
