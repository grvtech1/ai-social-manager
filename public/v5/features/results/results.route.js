import { api } from '../../../v2/core/dom.js';
import { loadResults } from './results.api.js';
import { resultsView, ranksView } from './results.view.js';
import { defaultHookPick, nextHookPick } from './hooks.model.js';
import { HOOK_KEYS, hookBodyView } from './hooks.view.js';
import { createAllVideos } from './all.page.js';

export function mount(view) {
  let active = true;
  let summary;
  let now;
  let allClick = () => false; // the clicks of the list of all videos and its comparison
  let loads = 0; // a number per drawing of the page: an answer meant for an earlier one is dropped
  let pick; // the Hook results choices; undefined until the first click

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
    const stamp = ++loads;
    const state = await loadResults(api);
    if (!active || stamp !== loads) return;
    now = Date.now();
    summary = state.summary;
    pick = undefined;
    allClick = summary ? createAllVideos({ view, posts: summary.posts, draw, api, live: () => active && stamp === loads }) : () => false;
    const markup = draw(() => resultsView(state, now));
    if (markup !== null) view.innerHTML = markup;
    view.removeAttribute('aria-busy');
    if (retry) (view.querySelector('[data-retry], [data-lead]') ?? view).focus();
  }

  // A Hook results chip redraws only its body. The chips outside the body keep their place, so only they change aria-pressed.
  function hookClick(chip) {
    const { hook, value } = chip.dataset;
    const key = HOOK_KEYS[hook];
    if (!key || !summary?.outcomes || chip.getAttribute('aria-pressed') === 'true') return;
    const before = pick ?? defaultHookPick(summary.outcomes);
    const next = nextHookPick(before, { [key]: value });
    if (next === before) return;
    const body = draw(() => hookBodyView(summary.outcomes, next));
    if (body === null) return;
    pick = next;
    for (const button of view.querySelectorAll('[data-hook]')) {
      if (button.dataset.hook === hook) button.setAttribute('aria-pressed', String(button.dataset.value === String(next[key])));
    }
    view.querySelector('#res-hooks-body').innerHTML = body;
    if (hook === 'kind') view.querySelector('[data-hook="kind"][aria-pressed="true"]')?.focus();
  }

  function click(event) {
    if (event.target.closest('[data-retry]')) return load(true);
    if (event.target.closest('form[data-add] [type="submit"]')) event.preventDefault(); // Save runs in the page: the form never submits itself
    if (allClick(event.target)) return;
    const hookChip = event.target.closest('[data-hook]');
    if (hookChip) return hookClick(hookChip);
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
