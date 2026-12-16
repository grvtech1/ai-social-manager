import { api } from '../../../v2/core/dom.js';
import { loadResults } from './results.api.js';
import { resultsView, ranksView } from './results.view.js';

export function mount(view) {
  let active = true;
  let summary;
  let now;

  async function load(retry = false) {
    view.setAttribute('aria-busy', 'true');
    view.innerHTML = String(resultsView({}));
    const state = await loadResults(api);
    if (!active) return;
    now = Date.now();
    summary = state.summary;
    view.innerHTML = String(resultsView(state, now));
    view.removeAttribute('aria-busy');
    if (retry) (view.querySelector('[data-retry], [aria-pressed="true"]') ?? view).focus();
  }

  function click(event) {
    if (event.target.closest('[data-retry]')) return load(true);
    const chip = event.target.closest('[data-platform]');
    if (!chip || !summary || chip.getAttribute('aria-pressed') === 'true') return;
    for (const button of view.querySelectorAll('[data-platform]')) {
      button.setAttribute('aria-pressed', String(button === chip));
    }
    view.querySelector('#res-ranks').innerHTML = String(ranksView(summary.posts, now, chip.dataset.platform));
  }

  view.addEventListener('click', click);
  load();
  return () => {
    active = false;
    view.removeEventListener('click', click);
  };
}
