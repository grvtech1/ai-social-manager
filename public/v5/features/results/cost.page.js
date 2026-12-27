// Results, "Time and money": reads for itself, so a fault here leaves the rest of the page as it is.
import { costModel } from './cost.model.js';
import { costAnswer, costView } from './cost.view.js';

export const COST_PATH = '/api/analytics/efficiency?days=30';

const NEAR = '0px 0px 200px 0px';

/** Calls `then` once, when `place` is about to come into sight. Where the browser cannot tell, at once. */
function whenNear(place, then, Watch) {
  if (!Watch || !place) { then(); return; }
  const watcher = new Watch((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    watcher.disconnect();
    then();
  }, { rootMargin: NEAR });
  watcher.observe(place);
}

/** Returns { click(target) }. */
export function createCost({ view, api, live, Watch = globalThis.IntersectionObserver }) {
  const slot = () => view.querySelector('#rc-body');
  let reading = false;

  async function read(again = false) {
    if (reading) return;
    reading = true;
    let model = null;
    try {
      model = costModel(await api('GET', COST_PATH));
    } catch {
      model = null; // said as a failed read, never as zero
    } finally {
      reading = false;
    }
    const place = slot();
    if (!live() || !place) return;
    place.innerHTML = String(costView(model));
    const line = view.querySelector('[data-answer="cost"]');
    if (line) line.textContent = `· ${costAnswer(model)}`;
    if (again) (place.querySelector('[data-rc-retry]') ?? view.querySelector('#rc-title'))?.focus();
  }

  // It stands at the foot of the page: it is read when he comes near its closed line, not when the page opens.
  whenNear(view.querySelector('[data-res-fold="cost"]') ?? slot(), () => { if (live()) read(); }, Watch);
  return {
    click(target) {
      if (!target.closest('[data-rc-retry]')) return false;
      read(true);
      return true;
    },
  };
}
