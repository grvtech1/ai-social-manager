import { api } from '../../../v2/core/dom.js';
import { browserStorage } from '../../core/drafts.js';
import { loadResults } from './results.api.js';
import { resultsView, ranksView } from './results.view.js';
import { defaultHookPick, nextHookPick } from './hooks.model.js';
import { HOOK_KEYS, hookBodyView } from './hooks.view.js';
import { createAllVideos } from './all.page.js';
import { createDue } from './due.page.js';
import { createWhere } from './where.page.js';
import { createReport } from './report.page.js';
import { createDraw } from './draw.page.js';
import { createAsked } from './asked.page.js';
import { createCost } from './cost.page.js';
import { getAppData } from '../../../v2/core/store.js';
import { html } from '../../core/html.js';

export function mount(view, route) {
  let active = true;
  let summary;
  let now;
  let allClick = () => false; // the clicks of the list of all videos and its comparison
  let where; // "Where viewers left" under a video of that list
  let added = []; // the drawing, the questions, time and money: each takes its own presses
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

  // The parts that read for themselves, each in its own place: the numbers that are due, the line under a video, the weekly report.
  function parts(stamp) {
    const live = () => active && stamp === loads;
    const posts = () => summary?.posts ?? [];
    // Numbers were saved or fetched: the list below shows them too. A read that fails keeps the list as it is.
    const onSaved = async () => {
      const state = await loadResults(api);
      if (!live() || !state.summary) return;
      summary = state.summary;
      allClick.update?.(summary.posts);
      drawing.update(summary.posts, summary.viewsByPlatform);
      where.redraw();
    };
    const drawing = createDraw({ view, posts: posts(), byPlatform: summary.viewsByPlatform, draw, live, now, series: summary.series });
    added = [drawing, createAsked({ view, list: summary.audienceQuestions, api, live }), createCost({ view, api, live })];
    where = createWhere({ view, posts, api, live });
    createDue({ slot: view.querySelector('#res-due'), api, live, onSaved, storage: browserStorage(), ages: summary.checkInHours, openFor: route?.params?.post ?? '', came: route?.params?.due === '1' });
    cover(live);
    createReport({ slot: view.querySelector('#res-report'), posts: posts(), api, live, answer: view.querySelector('[data-answer="report"]') });
  }

  // The best video's picture: from the app's shared list of videos when a page already read it, else one read of the list of items.
  // It comes after the page is drawn; without it the print keeps the title.
  async function cover(live) {
    const box = view.querySelector('[data-best-pic]');
    const id = box?.dataset?.bestPic;
    if (!id) return;
    let url = getAppData().store.get().snapshot?.videos.find(v => v.id === id)?.coverUrl;
    if (url === undefined) {
      try {
        url = (await api('GET', '/api/content')).find(item => item.id === id)?.coverUrl;
      } catch {
        return;
      }
    }
    if (url && live()) box.innerHTML = String(html`<img src="${url}" alt="" decoding="async">`);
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
    where = undefined;
    added = [];
    if (markup !== null && summary?.posts.length) parts(stamp);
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
    if (where?.click(event.target)) return;
    if (added.some(part => part.click(event.target))) return;
    if (allClick(event.target)) return where?.redraw(); // "Show all" draws the list again: the open line comes back under its row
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
