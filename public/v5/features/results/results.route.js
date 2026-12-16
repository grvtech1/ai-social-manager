import { api } from '../../../v2/core/dom.js';
import { loadResults } from './results.api.js';
import { resultsView, ranksView } from './results.view.js';

export function mount(view) {
  let active = true;
  let summary;
  let now;

  // A reply that passes the shape check can still hold a value the page cannot draw: then the whole
  // page shows the failed state and this returns null.
  function draw(render) {
    try {
      return String(render());
    } catch (err) {
      console.error('Results could not be drawn', err);
      summary = undefined;
      view.innerHTML = String(resultsView({ failed: true }));
      return null;
    }
  }

  async function load(retry = false) {
    view.setAttribute('aria-busy', 'true');
    view.innerHTML = String(resultsView({}));
    const state = await loadResults(api);
    if (!active) return;
    now = Date.now();
    summary = state.summary;
    const markup = draw(() => resultsView(state, now));
    if (markup !== null) view.innerHTML = markup;
    view.removeAttribute('aria-busy');
    if (retry) (view.querySelector('[data-retry], [aria-pressed="true"]') ?? view).focus();
  }

  function click(event) {
    if (event.target.closest('[data-retry]')) return load(true);
    const chip = event.target.closest('[data-platform]');
    if (!chip || !summary || chip.getAttribute('aria-pressed') === 'true') return;
    const ranks = draw(() => ranksView(summary.posts, now, chip.dataset.platform));
    if (ranks === null) return;
    for (const button of view.querySelectorAll('[data-platform]')) {
      button.setAttribute('aria-pressed', String(button === chip));
    }
    view.querySelector('#res-ranks').innerHTML = ranks;
  }

  view.addEventListener('click', click);
  load();
  return () => {
    active = false;
    view.removeEventListener('click', click);
  };
}
