// Phase 2: Series route. render(pageEl, rest, params) -> { destroy }
// allowed: ".overrides" here are riso take choices (unit -> seed), not the QC override column (privacy grep in qc-override.test.js).
// rest[0] = episode id (episode detail) or absent (list).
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
import { announce } from '../../core/a11y.js';
import {
  fetchEpisodes, fetchEpisode, fileEpisode, fetchJob, fetchStatus, fetchTakesSpace, freeTakes,
  fetchVoiceAccounts, startVoiceRun, cancelVoiceRun, localVoiceRun,
  pickTakes, fetchTakes, acceptStep, buildTimeline, makeStills, sendNote,
  renderEpisode as renderEp, cancelStep,
} from './series.api.js';
import { stageLabel, episodeDetail } from './series.model.js';
import { listHtml, loadingHtml as listLoading, loadFailedHtml as listFailed } from './list.view.js';
import { episodeHtml, loadingHtml as epLoading, loadFailedHtml as epFailed } from './episode.view.js';
import { filePanelHtml } from './file.view.js';
import { freeSpaceHtml } from './free-space.view.js';
import { stepFlowHtml, stepsByKind } from './step-flow.view.js';
import { fromScript } from './from-script.view.js';
import { buildVoiceDialog } from './voice.dialog.js';

const T = STRINGS.series;

/** The app's settings as the shell loaded them (state.settings), or null when they are not known yet. */
const lazySettings = async () => (await import('../../core/dom.js')).state.settings ?? null;

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The row as data. */
export const ROUTE_ROW = Object.freeze({ key: 'series', nav: 'series', title: T.title, match: (p) => p.name === 'series', kind: 'v2', load: () => import('./series.route.js') });

/** deps (tests): api, say, win, hostname, settings. */
export async function render(pageEl, rest, params, deps = {}) {
  const api = deps.api ?? lazyApi;
  const win = deps.win ?? globalThis;
  const doc = pageEl.ownerDocument;
  const host = deps.hostname ?? win.location?.hostname;
  const laptop = host === undefined || isLaptopHost(host);
  let alive = true;

  const sayFailed = (err) => {
    const why = failText(err);
    const what = why ? `${T.loadFailed} ${why}` : T.loadFailed;
    if (deps.announceError) deps.announceError(what);
    else announceError(what);
  };

  const episodeId = rest?.[0] ?? null;

  // The "turn it on" note. With the switch off every /api/riso call answers 409, which the browser logs as a red
  // error, so when the loaded settings say it is off the page shows the note without asking the server.
  const showDisabled = () => {
    // Create a real child element (so querySelector finds it in both real and fake DOM).
    // Use innerHTML on the wrapper for the link HTML (also readable via .innerHTML in tests).
    const wrap = doc.createElement('div');
    wrap.className = 'sr-disabled';
    wrap.setAttribute('data-riso-disabled', '');
    wrap.innerHTML = `<p>${escapeHtml(T.disabled)} <a href="#/settings/system?tab=advanced">${escapeHtml(T.disabledSettingsLink)}</a></p>`;
    pageEl.innerHTML = '';
    pageEl.append(wrap);
  };
  const settings = deps.settings !== undefined ? deps.settings : await lazySettings();

  if (settings && !settings.risoReels?.enabled) {
    showDisabled();
  } else if (episodeId === 'free-space') {
    await renderFreeSpace();
  } else if (episodeId) {
    await renderEpisodePage(episodeId);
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
        showDisabled();
        return;
      }
      pageEl.innerHTML = listFailed(failText(err));
      sayFailed(err);
      const btn = pageEl.querySelector('[data-action="retry"]');
      if (btn) btn.addEventListener('click', () => renderList());
      return;
    }
    if (!alive) return;

    const episodes = (data?.episodes ?? []).map((ep) => ({
      ...ep,
      _stageLabel: ep.stageLabel ?? stageLabel(ep.stage ?? ep._stage ?? null),
    }));

    // Phase 7: the disk band (shown only when space is low) and the way to the Free-space page (laptop).
    let disk = null;
    if (laptop) {
      try { disk = (await fetchStatus(api))?.disk ?? null; } catch { /* the band is optional */ }
      if (!alive) return;
    }
    pageEl.innerHTML = listHtml(episodes, data?.addable ?? [], laptop, disk)
      + (laptop ? `<p class="sr-free__link"><a href="#/series/free-space">Free space for takes</a></p>` : '');

    const addBtn = pageEl.querySelector('[data-action="add-episode"]');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        addBtn.textContent = 'Coming soon';
        addBtn.disabled = true;
      });
    }
  }

  async function renderFreeSpace() {
    pageEl.innerHTML = listLoading();
    let runs = [];
    if (laptop) {
      try { runs = (await fetchTakesSpace(api))?.runs ?? []; } catch (err) {
        if (!alive) return;
        pageEl.innerHTML = listFailed(failText(err));
        sayFailed(err);
        return;
      }
    }
    if (!alive) return;
    pageEl.innerHTML = freeSpaceHtml({ runs, laptop });
    const btn = pageEl.querySelector('[data-action="free-selected"]');
    if (!btn) return;
    let armed = null; // two clicks: the first names what will go, the second deletes exactly that list
    btn.addEventListener('click', async () => {
      const chosen = [...pageEl.querySelectorAll('.sr-free__pick')].filter((c) => c.checked && !c.disabled).map((c) => c.getAttribute('data-run-id'));
      const result = pageEl.querySelector('.sr-free__result');
      if (!chosen.length) { if (result) result.textContent = 'Choose at least one run.'; return; }
      if (!armed || armed.join(',') !== chosen.join(',')) {
        armed = chosen;
        btn.textContent = `Click again to delete the takes of ${chosen.length} run${chosen.length === 1 ? '' : 's'}`;
        return;
      }
      btn.disabled = true;
      try {
        const out = await freeTakes(api, chosen);
        if (!alive) return;
        const n = (out?.freed ?? []).reduce((sum, f) => sum + (f.deletedWavs ?? 0), 0);
        await renderFreeSpace();
        const after = pageEl.querySelector('.sr-free__result');
        const said = `Deleted ${n} take file${n === 1 ? '' : 's'}.`;
        if (after) after.textContent = said;
        announce('polite', said);
      } catch (err) {
        if (!alive) return;
        sayFailed(err);
        btn.disabled = false;
        armed = null;
        btn.textContent = 'Delete the chosen takes';
      }
    });
  }

  async function renderEpisodePage(id) {
    pageEl.innerHTML = epLoading();
    let data;
    try {
      data = await fetchEpisode(api, id);
    } catch (err) {
      if (!alive) return;
      pageEl.innerHTML = epFailed(failText(err));
      sayFailed(err);
      const btn = pageEl.querySelector('[data-action="retry"]');
      if (btn) btn.addEventListener('click', () => renderEpisodePage(id));
      return;
    }
    if (!alive) return;
    const detail = episodeDetail(data.episode, data.steps, data.readiness);
    let kinds = stepsByKind(data.steps);

    // Load takes for the pick step if it has one that is done/accepted
    let takes = null;
    const pickStep = kinds.pick ?? null;
    if (pickStep && (pickStep.status === 'done' || pickStep.status === 'accepted')) {
      try {
        const tr = await fetchTakes(api, pickStep.id);
        if (!alive) return;
        takes = tr.takes ?? null;
      } catch { /* non-fatal: takes section shows "Loading..." */ }
    }

    const scriptMade = Boolean(fromScript(kinds.stills));
    pageEl.innerHTML = episodeHtml(detail, { fromScript: scriptMade });

    // ---- Step flow container ----
    const flowContainer = doc.createElement('div');
    flowContainer.className = 'se-step-flow-wrap';

    // State for the voice dialog / active run (mutable per render)
    let activeRunId = data.activeVoiceRunId ?? null;
    let overrides = {};

    // A quiet redraw (the 5 s watch, job polling) is skipped when nothing changed, so a playing video,
    // the takes players, typed text and focus are not reset while something runs.
    let lastSig = null;
    const renderFlow = ({ quiet = false } = {}) => {
      const sig = JSON.stringify({ kinds, takes, overrides, activeRunId });
      if (quiet && sig === lastSig) return;
      lastSig = sig;
      flowContainer.innerHTML = stepFlowHtml({
        byKind: kinds,
        takes,
        overrides,
        episodeTitle: detail.title ?? detail.reel_rel,
        laptop,
        activeRunId,
      });
    };

    renderFlow();
    pageEl.appendChild(flowContainer);

    // ---- File panel ----
    const panelContainer = doc.createElement('div');
    panelContainer.className = 'se-file-panel-wrap';
    if (!scriptMade) panelContainer.innerHTML = filePanelHtml({ state: 'idle' });
    pageEl.appendChild(panelContainer);

    // ---- Refresh helper: re-fetch episode, re-render step flow ----
    const refresh = async ({ quiet = false } = {}) => {
      if (!alive) return;
      try {
        const fresh = await fetchEpisode(api, id);
        if (!alive) return;
        if (!data.readiness && fresh.readiness) return renderEpisodePage(id); // a reel made from a script: its folder is there now
        const freshKinds = stepsByKind(fresh.steps);
        kinds = freshKinds; // replace, never merge: a step that went away must leave the screen
        activeRunId = fresh.activeVoiceRunId ?? null;
        // Reload takes if pick step changed
        const fp = freshKinds.pick ?? null;
        if (fp && (fp.status === 'done' || fp.status === 'accepted')) {
          try {
            const tr = await fetchTakes(api, fp.id);
            if (alive) takes = tr.takes ?? null;
          } catch { /* non-fatal */ }
        } else if (!fp || !['done', 'accepted'].includes(fp?.status)) {
          takes = null;
        }
        if (alive) renderFlow({ quiet });
      } catch { /* ignore refresh errors */ }
      scheduleWatch();
    };

    // While anything runs (a step, a Kaggle voice run, the quality check after a render) the page refreshes
    // itself every 5 s, so "running" never freezes on screen.
    let watchTimer = null;
    // Stops on its own: a step left "running" by an app restart is watched for 3 h at most, and a render
    // whose quality check never started (the check job failed early) for 15 min.
    const recent = (step, ms) => Date.now() - Date.parse(step.updated_at ?? step.created_at ?? 0) < ms;
    const needsWatch = () => {
      if (activeRunId) return true;
      if (Object.values(kinds).some((s) => (s.status === 'queued' || s.status === 'running') && recent(s, 3 * 60 * 60_000))) return true;
      const r = kinds.render;
      const g = kinds.gate;
      return r?.status === 'done' && recent(r, 15 * 60_000) && !(g && g.parent_id === r.id && ['done', 'failed', 'cancelled'].includes(g.status));
    };
    const scheduleWatch = () => {
      if (!alive || watchTimer || !needsWatch()) return;
      watchTimer = setTimeout(() => { watchTimer = null; refresh({ quiet: true }); }, 5_000);
    };
    scheduleWatch();

    // ---- Step flow event delegation ----
    flowContainer.addEventListener('click', async (ev) => {
      if (!alive) return;
      const btn = ev.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');

      // ---- Voice: open Kaggle dialog ----
      if (action === 'voice-kaggle') {
        if (!laptop) return;
        btn.disabled = true;
        try {
          const acc = await fetchVoiceAccounts(api);
          if (!alive) return;
          const dialogHost = flowContainer.querySelector('[data-voice-dialog-host]');
          if (!dialogHost) return;
          dialogHost.innerHTML = '';
          const dialog = buildVoiceDialog({
            accounts: acc.accounts ?? [],
            runsInUse: acc.runsInUse ?? 0,
            maxRuns: acc.maxRuns ?? 2,
            lineCount: acc.lineCount ?? 0,
            seeds: acc.seeds ?? [1, 2, 3, 4, 5, 6, 7, 8],
            onCancel: () => { dialogHost.innerHTML = ''; btn.disabled = false; },
            onStart: async ({ account, seeds }) => {
              dialogHost.innerHTML = '';
              const voiceSection = flowContainer.querySelector('[data-step="voice"]');
              if (voiceSection) voiceSection.innerHTML = `<h2 class="se-step__heading">Voice</h2><p class="se-step-progress">Starting voice run…</p>`;
              try {
                const res = await startVoiceRun(api, id, { account, seeds });
                if (!alive) return;
                activeRunId = res.runId ?? null;
                await refresh();
                if (!alive) return;
                // Poll while voice is running
                const startedAt = Date.now();
                while (alive && Date.now() - startedAt < 60 * 60_000) {
                  const vStep = kinds.voice;
                  if (!vStep || ['done', 'failed', 'cancelled'].includes(vStep.status)) break;
                  await sleep(5_000);
                  await refresh();
                }
                activeRunId = null;
                if (alive) renderFlow();
              } catch (err) {
                if (!alive) return;
                activeRunId = null;
                sayFailed(err);
                await refresh();
              }
            },
          });
          dialogHost.appendChild(dialog);
        } finally {
          if (alive) btn.disabled = false;
        }
      }

      // ---- Voice: show local input ----
      if (action === 'voice-local') {
        const form = flowContainer.querySelector('.se-voice-local-form');
        if (form) form.hidden = !form.hidden;
      }

      // ---- Voice: submit local run dir ----
      if (action === 'voice-local-submit') {
        if (!laptop) return;
        const input = flowContainer.querySelector('#se-voice-rundir');
        const runDir = input?.value?.trim() ?? '';
        if (!runDir) { input?.focus(); return; }
        btn.disabled = true;
        try {
          await localVoiceRun(api, id, runDir);
          if (!alive) return;
          await refresh();
        } catch (err) {
          if (alive) sayFailed(err);
        } finally {
          if (alive) btn.disabled = false;
        }
      }

      // ---- Voice: cancel run ----
      if (action === 'cancel-voice') {
        if (!laptop) return;
        const runId = btn.getAttribute('data-run-id') ?? activeRunId;
        if (!runId) return;
        btn.disabled = true;
        try {
          await cancelVoiceRun(api, runId);
          if (!alive) return;
          activeRunId = null;
          await refresh();
        } catch (err) {
          if (alive) sayFailed(err);
        } finally {
          if (alive) btn.disabled = false;
        }
      }

      // ---- Pick: start pick ----
      if (action === 'pick-takes') {
        if (!laptop) return;
        btn.disabled = true;
        try {
          const queued = await pickTakes(api, id, { overrides });
          if (!alive) return;
          await pollJobAndRefresh(queued.jobId);
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }

      // ---- Pick: pick again with overrides ----
      if (action === 'pick-again') {
        if (!laptop) return;
        btn.disabled = true;
        try {
          const queued = await pickTakes(api, id, { overrides });
          if (!alive) return;
          await pollJobAndRefresh(queued.jobId);
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }

      // ---- Pick: override radio changed ----
      if (action === 'override-take') {
        const unitId = btn.getAttribute('data-unit-id');
        const seed = Number(btn.getAttribute('data-seed'));
        if (unitId && !Number.isNaN(seed)) {
          overrides = { ...overrides, [unitId]: seed };
          renderFlow();
        }
      }

      // ---- Pick: accept narration ----
      if (action === 'accept-pick') {
        if (!laptop) return;
        const pk = kinds.pick;
        if (!pk) return;
        btn.disabled = true;
        try {
          await acceptStep(api, pk.id);
          if (!alive) return;
          await refresh();
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }

      // ---- Timing: build ----
      if (action === 'build-timeline') {
        if (!laptop) return;
        btn.disabled = true;
        try {
          const queued = await buildTimeline(api, id);
          if (!alive) return;
          await pollJobAndRefresh(queued.jobId);
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }

      // ---- Stills: make / make again ----
      if (action === 'make-stills') {
        if (!laptop) return;
        btn.disabled = true;
        try {
          const queued = await makeStills(api, id);
          if (!alive) return;
          await pollJobAndRefresh(queued.jobId);
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }

      // ---- Stills: accept ----
      if (action === 'accept-stills') {
        if (!laptop) return;
        const st = kinds.stills;
        if (!st) return;
        btn.disabled = true;
        try {
          await acceptStep(api, st.id);
          if (!alive) return;
          await refresh();
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }

      // ---- Stills: send note ----
      if (action === 'send-note') {
        if (!laptop) return;
        const ta = flowContainer.querySelector('#se-stills-note');
        const text = ta?.value?.trim() ?? '';
        if (!text) { ta?.focus(); return; }
        btn.disabled = true;
        try {
          await sendNote(api, id, text);
          if (!alive) return;
          if (ta) ta.value = '';
        } catch (err) {
          if (alive) sayFailed(err);
        } finally {
          if (alive) btn.disabled = false;
        }
      }

      // ---- Render: start render ----
      if (action === 'render-video') {
        if (!laptop) return;
        btn.disabled = true;
        const pickStep = kinds.pick;
        const pickResult = (() => {
          try { return pickStep?.result_json ? JSON.parse(pickStep.result_json) : {}; } catch { return {}; }
        })();
        const voiceDir = pickResult.voiceDir ?? null;
        try {
          const queued = await renderEp(api, id, voiceDir);
          if (!alive) return;
          await pollJobAndRefresh(queued.jobId);
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }

      // ---- Render: cancel ----
      if (action === 'cancel-render') {
        if (!laptop) return;
        const stepId = btn.getAttribute('data-step-id');
        if (!stepId) return;
        btn.disabled = true;
        try {
          await cancelStep(api, stepId);
          if (!alive) return;
          await refresh();
        } catch (err) {
          if (alive) { sayFailed(err); btn.disabled = false; }
        }
      }
    });

    // ---- File panel event delegation ----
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

    async function pollJobAndRefresh(jobId) {
      // A render takes ~10 min and pick/stills a few: wait as long as the job runs, refreshing the page meanwhile.
      const job = await pollJob(api, jobId, { maxMs: 3 * 60 * 60_000, everyMs: 3_000, onTick: () => refresh({ quiet: true }) });
      if (!alive) return;
      await refresh();
      // Said once through the page's polite region (the step sections themselves are not live regions).
      if (job?.status === 'succeeded') announce('polite', 'The step finished.');
      else if (job?.status === 'failed') announce('polite', 'The step failed. The episode page shows why.');
      return job;
    }
  }

  /**
   * Poll a job until it reaches a final state.
   */
  async function pollJob(apiFn, jobId, { maxMs = 60_000, everyMs = 1_000, onStillWaiting = null, onTick = null } = {}) {
    const started = Date.now();
    let notifiedStill = false;
    while (alive && Date.now() - started < maxMs) {
      const { job } = await fetchJob(apiFn, jobId);
      if (job && ['succeeded', 'failed', 'cancelled'].includes(job.status)) return job;
      if (!notifiedStill && Date.now() - started > 60_000) {
        notifiedStill = true;
        onStillWaiting?.();
      }
      await sleep(everyMs);
      if (onTick && alive) await onTick();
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
