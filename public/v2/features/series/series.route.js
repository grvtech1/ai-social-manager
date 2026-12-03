// Phase 1: Series route. render(pageEl, rest, params) -> { destroy }
// rest[0] = episode id (episode detail) or absent (list).
// Everything is read-only in Phase 1: no write actions, no buttons beyond Open.
//
// The ONE line the merge captain puts in ROUTES in public/v2/core/routes.js:
//   { key: 'series', nav: 'series', title: S.titles.series, match: named('series'), kind: 'v2', load: () => import('../features/series/series.route.js') },
// and the NAV entry:
//   { key: 'series', hash: '#/series', icon: 'film', tab: 't-x', phone: 'more' },
import { STRINGS } from '../../strings/en.js';
import { isLaptopHost } from '../../shared/laptop-host.js';
import { failText } from '../../core/request.js';
import { lazyApi } from '../../core/jobs.js';
import { announceError } from '../../ui/state.js';
import { fetchEpisodes, fetchEpisode, fileEpisode, fetchJob } from './series.api.js';
import { stageLabel, episodeDetail } from './series.model.js';
import { listHtml, loadingHtml as listLoading, loadFailedHtml as listFailed } from './list.view.js';
import { episodeHtml, loadingHtml as epLoading, loadFailedHtml as epFailed } from './episode.view.js';
import { filePanelHtml } from './file.view.js';

const T = STRINGS.series;

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The row as data. */
export const ROUTE_ROW = Object.freeze({ key: 'series', nav: 'series', title: T.title, match: (p) => p.name === 'series', kind: 'v2', load: () => import('./series.route.js') });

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
        // Create a real child element (so querySelector finds it in both real and fake DOM).
        // Use innerHTML on the wrapper for the link HTML (also readable via .innerHTML in tests).
        const wrap = doc.createElement('div');
        wrap.className = 'sr-disabled';
        wrap.setAttribute('data-riso-disabled', '');
        wrap.innerHTML = `<p>${escapeHtml(T.disabled)} <a href="#/settings/system?tab=advanced">${escapeHtml(T.disabledSettingsLink)}</a></p>`;
        pageEl.innerHTML = '';
        pageEl.append(wrap);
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

    // Append the "File as draft" panel as a real DOM element so event delegation works
    // regardless of innerHTML implementation.
    const panelContainer = doc.createElement('div');
    panelContainer.className = 'se-file-panel-wrap';
    panelContainer.innerHTML = filePanelHtml({ state: 'idle' });
    pageEl.appendChild(panelContainer);

    // Event delegation: wire check/save actions on panelContainer (not pageEl) so that
    // only buttons inside the panel are caught, and the listener is scoped to this render.
    panelContainer.addEventListener('click', async (ev) => {
      if (!alive) return;
      const btn = ev.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');

      if (action === 'check') {
        panelContainer.innerHTML = filePanelHtml({ state: 'checking' });
        try {
          const queued = await fileEpisode(api, id, 'dry');
          const job = await pollJob(api, queued.jobId);
          if (!alive) return;
          if (job?.status === 'succeeded' && job.result?.dryRun) {
            const fingerprint = job.result.baseKey ?? queued.jobId;
            panelContainer.innerHTML = filePanelHtml({
              state: job.result.guards?.some((g) => g.ok === false) ? 'failed' : 'passed',
              guards: job.result.guards ?? [],
              fingerprint,
            });
          } else {
            panelContainer.innerHTML = filePanelHtml({ state: 'failed', guards: job?.result?.guards ?? [] });
          }
        } catch {
          if (!alive) return;
          panelContainer.innerHTML = filePanelHtml({ state: 'failed' });
        }
      }

      if (action === 'save') {
        panelContainer.innerHTML = filePanelHtml({ state: 'saving' });
        try {
          const queued = await fileEpisode(api, id, 'save');
          // Save can take up to 10 minutes; show 'still-saving' after 60 s to reassure the user.
          const job = await pollJob(api, queued.jobId, {
            maxMs: 10 * 60_000,
            onStillWaiting: () => { if (alive) panelContainer.innerHTML = filePanelHtml({ state: 'still-saving' }); },
          });
          if (!alive) return;
          if (job?.status === 'succeeded' && job.result?.contentId) {
            panelContainer.innerHTML = filePanelHtml({
              state: 'saved',
              contentId: job.result.contentId,
              title: detail.title ?? detail.reel_rel,
            });
          } else {
            panelContainer.innerHTML = filePanelHtml({ state: 'failed' });
          }
        } catch {
          if (!alive) return;
          panelContainer.innerHTML = filePanelHtml({ state: 'failed' });
        }
      }
    });
  }

  /**
   * Poll a job until it reaches a final state.
   * @param {Function} apiFn
   * @param {string} jobId
   * @param {{ maxMs?: number, everyMs?: number, onStillWaiting?: Function }} opts
   */
  async function pollJob(apiFn, jobId, { maxMs = 60_000, everyMs = 1_000, onStillWaiting = null } = {}) {
    const started = Date.now();
    let notifiedStill = false;
    while (alive && Date.now() - started < maxMs) {
      const { job } = await fetchJob(apiFn, jobId);
      if (job && ['succeeded', 'failed', 'cancelled'].includes(job.status)) return job;
      if (!notifiedStill && Date.now() - started > 60_000) {
        notifiedStill = true;
        onStillWaiting?.();
      }
      await new Promise((r) => setTimeout(r, everyMs));
    }
    if (!alive) return null;
    throw new Error('Job timed out waiting for result');
  }

  return {
    destroy() {
      alive = false;
    },
  };
}
