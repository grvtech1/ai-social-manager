// Results, "Time and money": reads for itself, so a fault here leaves the rest of the page as it is.
import { costModel } from './cost.model.js';
import { costView } from './cost.view.js';

export const COST_PATH = '/api/analytics/efficiency?days=30';

/** Returns { click(target) }. */
export function createCost({ view, api, live }) {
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
    if (again) (place.querySelector('[data-rc-retry]') ?? view.querySelector('#rc-title'))?.focus();
  }

  read();
  return {
    click(target) {
      if (!target.closest('[data-rc-retry]')) return false;
      read(true);
      return true;
    },
  };
}
