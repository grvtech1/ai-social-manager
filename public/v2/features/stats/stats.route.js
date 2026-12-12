// R4-V2 P6-B3: the Stats route. render(pageEl, rest, params) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document. The page opens on "This week" (?tab= can open another tab, and the old
// #/learning address arrives as ?tab=learning). Learning and Check-ins and imports are the v1 pages, mounted inside their tab the first
// time it is shown, until they are rebuilt.
//
// The ONE line the merge captain puts in ROUTES in public/v2/core/routes.js (it replaces the legacy `stats` row):
//   { key: 'stats', nav: 'stats', title: S.titles.stats, match: named('stats'), kind: 'v2', load: () => import('../features/stats/stats.route.js') },
// and the one line in public/v2/css/v2.css (after the components imports):
//   @import url('./features/stats.css') layer(features);
import { announce } from '../../core/a11y.js';
import { createTabs } from '../../ui/pp-tabs.js';
import { loading } from '../../ui/state.js';
import { fmt } from '../../ui/button.js';
import { STRINGS as S } from '../../strings/en.js';
import { loadStats } from './stats.api.js';
import { resolveTab } from './stats.model.js';
import { headerHtml, weekHtml, videosHtml, viewHtml, drawCharts, watchCharts, dropDuplicateHeading, loadFailedHtml, VIEW_MODES } from './stats.view.js';
import { failText } from '../../core/request.js';
import { mountComparison } from './stats-compare.js';

const T = S.stats;
const LEGACY = Object.freeze({ learning: () => import('../../../js/views/learning.js'), more: () => import('../../../js/views/analytics.js') });

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'stats', nav: 'stats', title: S.titles.stats, match: (p) => p.name === 'stats', kind: 'v2', load: () => import('./stats.route.js') });

/** deps (tests): load, say(kind, text), legacy { learning, more }, win. */
export async function render(pageEl, rest, params, deps = {}) {
  const load = deps.load ?? loadStats;
  const say = deps.say ?? announce;
  const legacy = deps.legacy ?? LEGACY;
  const win = deps.win ?? globalThis;
  const doc = pageEl.ownerDocument;

  let alive = true;
  let stats = null;
  let tabs = null;
  let mode = VIEW_MODES[0];
  let watcher = null;
  const mounted = new Set();
  const comparison = new AbortController();

  const panel = (id) => tabs?.el.querySelector(`.pp-tabs__panel[data-tab="${id}"]`) ?? null;
  const fill = (el, markup) => { el.classList.add('st-panel'); el.innerHTML = String(markup); };

  async function mountLegacy(id) {
    const box = panel(id);
    if (!box || mounted.has(id)) return;
    mounted.add(id);
    box.innerHTML = `<p class="st-note">${T.more.loading}</p>`;
    try {
      const mod = await legacy[id]();
      if (!alive) return;
      const host = doc.createElement('div');
      host.className = 'st-legacy';
      box.replaceChildren(host);
      await mod.render(host, [], { tab: 'numbers' });
      if (id === 'more') dropDuplicateHeading(host); // the page already has its title and its tabs
    } catch (err) {
      if (!alive) return;
      const what = fmt(T.more.failed, { why: err.message });
      box.textContent = what;
      say('assertive', what);
    }
  }

  const shown = (id) => {
    if (id === 'videos' && mode === 'charts') drawCharts(panel('videos'), stats);
    if (id === 'learning' || id === 'more') mountLegacy(id);
    if (id === 'compare' && !mounted.has(id)) {
      mounted.add(id);
      mountComparison(panel(id), { api: deps.compareApi, signal: comparison.signal, say });
    }
  };

  function show(next) {
    stats = next;
    pageEl.innerHTML = `${headerHtml(stats)}<div class="st-stack" id="st-host"></div>`;
    tabs = createTabs({
      label: T.tabsLabel, selected: resolveTab(params?.tab), onSelect: shown, doc,
      tabs: [
        { id: 'week', label: T.tabs.week, panel: (el) => fill(el, weekHtml(stats)) },
        { id: 'videos', label: T.tabs.videos, panel: (el) => fill(el, videosHtml(stats, mode)) },
        { id: 'compare', label: T.tabs.compare, panel: (el) => fill(el, '') },
        { id: 'learning', label: T.tabs.learning, panel: (el) => fill(el, '') },
        { id: 'more', label: T.tabs.more, panel: (el) => fill(el, '') },
      ],
    });
    const host = pageEl.querySelector('#st-host');
    host.append(tabs.el);
    shown(tabs.selectedId());
    // the router attaches this page AFTER render() returns, so on a direct open the charts have no width yet: draw them when the host gets its size
    watcher?.stop();
    watcher = watchCharts({ host, win, redraw: () => { if (alive && stats && tabs?.selectedId() === 'videos' && mode === 'charts') drawCharts(panel('videos'), stats); } });
  }

  async function refresh() {
    pageEl.innerHTML = `${headerHtml(null)}${loading({ shape: 'page' })}`;
    try {
      const next = await load({});
      if (alive) show(next);
    } catch (err) {
      if (!alive || err?.name === 'AbortError') return;
      const what = failText(err, T.loadFailed);
      pageEl.innerHTML = String(loadFailedHtml(what));
      say('assertive', what);
    }
  }

  pageEl.setAttribute('data-screen', 'stats');
  pageEl.addEventListener('click', (ev) => { if (ev.target?.closest?.('[data-action="retry"]')) refresh(); });
  pageEl.addEventListener('change', (ev) => {
    if (ev.target?.name !== 'sview' || !VIEW_MODES.includes(ev.target.value) || !stats) return;
    mode = ev.target.value;
    const view = panel('videos')?.querySelector('#st-view');
    if (view) view.innerHTML = String(viewHtml(stats, mode));
    if (mode === 'charts') drawCharts(panel('videos'), stats);
  });
  await refresh();
  return { destroy: () => { alive = false; comparison.abort(); watcher?.stop(); } };
}
