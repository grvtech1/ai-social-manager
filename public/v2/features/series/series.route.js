// Phase 1: Series route. render(pageEl, rest, params) -> { destroy }
// rest[0] = episode id (episode detail) or absent (list).
// Everything is read-only in Phase 1: no write actions, no buttons beyond Open.
//
// The ONE line the merge captain puts in ROUTES in public/v2/core/routes.js:
//   { key: 'series', nav: 'videos', title: S.titles.series, match: named('series'), kind: 'v2', load: () => import('../features/series/series.route.js') },
// and the NAV entry:
//   { key: 'series', hash: '#/series', icon: 'film', tab: 't-x', phone: 'more' },
import { STRINGS } from '../../strings/en.js';
import { isLaptopHost } from '../../shared/laptop-host.js';
import { failText } from '../../core/request.js';
import { lazyApi } from '../../core/jobs.js';
import { announceError } from '../../ui/state.js';
import { fetchEpisodes, fetchEpisode } from './series.api.js';
import { stageLabel, episodeDetail } from './series.model.js';
import { listHtml, loadingHtml as listLoading, loadFailedHtml as listFailed } from './list.view.js';
import { episodeHtml, loadingHtml as epLoading, loadFailedHtml as epFailed } from './episode.view.js';

const T = STRINGS.series;

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The row as data. */
export const ROUTE_ROW = Object.freeze({ key: 'series', nav: 'videos', title: T.title, match: (p) => p.name === 'series', kind: 'v2', load: () => import('./series.route.js') });

/** deps (tests): api, say, win, hostname. */
export async function render(pageEl, rest, params, deps = {}) {
  // The shared v2 api: it throws an ApiError (status + code) on a refused answer, so the flag-off 409 reaches the
  // "turned off" panel instead of looking like an empty list, and it sends the CSRF header. No v2 file calls fetch.
  const api = deps.api ?? lazyApi;
  const win = deps.win ?? globalThis;
  const doc = pageEl.ownerDocument;
  const host = deps.hostname ?? win.location?.hostname;
  const laptop = host === undefined || isLaptopHost(host);
  let alive = true;

  // The error box has no role of its own: the page says the same sentence once, in the one assertive region.
  const sayFailed = (err) => {
    const why = failText(err);
    const what = why ? `${T.loadFailed} ${why}` : T.loadFailed;
    if (deps.announceError) deps.announceError(what);
    else announceError(what);
  };

  const episodeId = rest?.[0] ?? null;

  if (episodeId) {
    await renderEpisode(episodeId);
  } else {
    await renderList();
  }

  async function renderList() {
    pageEl.innerHTML = listLoading();
    let data;
    try {
      data = await fetchEpisodes(api);
    } catch (err) {
      if (!alive) return;
      if (err?.code === 'riso_disabled' || err?.status === 409) {
        pageEl.innerHTML = `<div class="sr-disabled" data-riso-disabled><p>${escapeHtml(T.disabled)}</p></div>`;
        return;
      }
      pageEl.innerHTML = listFailed(failText(err));
      sayFailed(err);
      const btn = pageEl.querySelector('[data-action="retry"]');
      if (btn) btn.addEventListener('click', () => renderList());
      return;
    }
    if (!alive) return;

    // Use server-derived stage/stageLabel; fall back to client-side stageLabel() for safety.
    const episodes = (data?.episodes ?? []).map((ep) => ({
      ...ep,
      _stageLabel: ep.stageLabel ?? stageLabel(ep.stage ?? ep._stage ?? null),
    }));

    pageEl.innerHTML = listHtml(episodes, data?.addable ?? [], laptop);

    // Wire the Add episode button (Phase 1: not yet functional — Phase 2 adds the dialog)
    const addBtn = pageEl.querySelector('[data-action="add-episode"]');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        // Phase 1: register dialog is not implemented yet
        addBtn.textContent = 'Coming soon';
        addBtn.disabled = true;
      });
    }
  }

  async function renderEpisode(id) {
    pageEl.innerHTML = epLoading();
    let data;
    try {
      data = await fetchEpisode(api, id);
    } catch (err) {
      if (!alive) return;
      pageEl.innerHTML = epFailed(failText(err));
      sayFailed(err);
      const btn = pageEl.querySelector('[data-action="retry"]');
      if (btn) btn.addEventListener('click', () => renderEpisode(id));
      return;
    }
    if (!alive) return;
    const detail = episodeDetail(data.episode, data.steps, data.readiness);
    pageEl.innerHTML = episodeHtml(detail);
  }

  return {
    destroy() {
      alive = false;
    },
  };
}
