// The wiring of the 3D engine's check card. It reads only (one GET), when the Reel engine group is opened and on "Check again". The route
// is laptop only: a phone is told so and nothing is asked. The card is written again as a whole, so focus is put back on its button.
import { readReel, REEL_STATUS_PATH } from './reel-check.model.js';
import { reelCheckView } from './reel-check.view.js';

/** deps: view, request(method, path), listen(type, fn) on the view, isAlive(), phone(). Returns { show, redraw }. */
export function mountReelCheck({ view, request, listen, isAlive, phone }) {
  let state = Object.freeze({ status: 'idle', data: null });
  let reading = false;

  function paint() {
    const slot = view.querySelector('[data-slot="reel-check"]');
    if (!slot || !isAlive()) return;
    const had = slot.contains(view.ownerDocument?.activeElement ?? null);
    slot.innerHTML = String(reelCheckView(phone() ? { status: 'phone' } : state));
    if (had) slot.querySelector('[data-reel]')?.focus?.({ preventScroll: true });
  }

  async function show() {
    if (phone() || reading) { paint(); return; }
    reading = true;
    if (state.status !== 'ready') { state = Object.freeze({ status: 'loading', data: null }); paint(); }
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
