// Studio -> "Poori AI video": the 3D reel engine card (R3-PORT-4). Pick a reel folder, then Estimate, Preview or Render; the card
// follows the job (a bar, the last events, Stop) and shows the result: a preview video, or the filed item and its video.
// CSP: no inline styles, no inline handlers. html`` escapes all data; a link from the server is drawn only in the exact shape the
// app writes. The drawing is pure (reelEngineView) so tests can check it without a browser; the wiring below it is thin.
import { api, act, html, modal, mount, remount, fmtDate, badge } from '../lib.js';
import { videoHref, settingsHref } from '../app-links.js';
import { REEL_ENGINE as T } from '../strings.js';

const API = '/api/engine-reels';
const POLL_RUNNING_MS = 4000;
const POLL_WAITING_MS = 15000;
const ACTIVE = ['queued', 'running', 'paused'];
const EVENTS_SHOWN = 5;
const PREVIEW_AUDIO = Object.freeze({
  mix: 'Preview with the reel’s sound mix.',
  voice: 'Preview with narration. Add a WAV mix to hear music and effects.',
  none: 'Picture-only preview. Add a narration or mix WAV to hear sound.',
  failed: 'Picture-only preview: the sound could not be added. Check the WAV in the reel spec (the job log says why).',
});
const PREVIEW_URL = /^\/api\/engine-reels\/preview\/job_[0-9a-z]{6,40}$/;
const VIDEO_URL = /^\/files\/media\/[\w.%-]+(\/[\w.%-]+)+\.mp4$/;
const ID = /^[A-Za-z0-9_-]{3,80}$/;

// ---- words ----

const plural = (n, one, many) => (n === 1 ? one : many);
const timeOf = (iso) => fmtDate(iso, true);

/** "Full size: 3 windows, 1 reused, 2 to make. About 4.5 minutes." */
export function estimateText(e) {
  if (!e?.windows) return '';
  const { total, cached, toRender } = e.windows;
  const size = e.mode === 'preview' ? 'Preview size' : 'Full size';
  const windows = `${total} ${plural(total, 'window', 'windows')}`;
  if (toRender === 0) return `${size}: ${windows}, all reused. Nothing to make.`;
  const reused = cached === 0 ? 'none reused' : `${cached} reused`;
  const minutes = typeof e.minutes === 'number' ? ` About ${e.minutes} ${plural(e.minutes, 'minute', 'minutes')}.` : '';
  return `${size}: ${windows}, ${reused}, ${toRender} to make.${minutes}`;
}

/** One plain sentence for where a job is. */
export function jobHeadline(job) {
  switch (job?.status) {
    case 'queued': return job.attempt > 0 ? (job.retryAt ? `${T.retryAt} ${timeOf(job.retryAt)}.` : T.retryLater) : T.queued;
    case 'paused': return T.paused;
    case 'running': {
      const p = job.progress;
      if (!p || p.toRender === null) return T.starting;
      return p.toRender === 0 ? T.assembling : `Making windows: ${p.done} of ${p.toRender} done.`;
    }
    case 'succeeded': return job.mode === 'full' ? T.renderReady : T.previewReady;
    case 'failed': return T.failed;
    case 'cancelled': return T.stopped;
    default: return '';
  }
}

// ---- the exact range preview (Slice 1A) ----

const secs3 = (s) => `${s.toFixed(3)} s`;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * The player model of an exact range preview (the engine's rule, B1): the preview's first frame is 0:00 and is frame f0 of the reel;
 * it ends before frame f1. reelAt / frameAt: from the preview's clock; playerAt: a reel time to the preview's clock (null outside the part).
 */
export function previewClock(range) {
  const { f0, f1, fps, start } = range;
  return Object.freeze({
    durationS: (f1 - f0) / fps,
    reelAt: (t) => start + t,
    frameAt: (t) => Math.min(f1 - 1, f0 + Math.floor(t * fps + 1e-9)),
    playerAt: (reelT) => (reelT >= start - 1e-9 && Math.round(reelT * fps * 1e6) / 1e6 < f1 ? Math.max(0, reelT - start) : null),
    label: (t) => `${mmss(t)} (${secs3(start + t)} in the reel)`,
  });
}

/** The From / To fields -> { range: { start, end } | null } or { error } (the server checks the rest with the engine's own rules). */
export function rangeBody(from, to) {
  const a = String(from ?? '').trim();
  const b = String(to ?? '').trim();
  if (!a && !b) return { range: null };
  const [start, end] = [Number(a), Number(b)];
  if (!a || !b || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < 0) return { error: T.rangeBad };
  return { range: { start, end } };
}

const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, k) => (k in vars ? String(vars[k]) : whole));

function rangeHtml(r) {
  const g = r.range;
  const clock = previewClock(g); // the preview's own clock (first frame 0:00) against the reel's
  const part = fill(T.rangePart, { start: secs3(g.start), end: secs3(g.end), f0: g.f0, last: g.f1 - 1, frames: g.frames, fps: g.fps });
  const times = fill(T.rangeClock, { first: clock.label(0), end: clock.label(clock.durationS) });
  const sound = r.audioMode === 'none' ? T.rangeSound.none : T.rangeSound[r.previewAudio] ?? '';
  return html`<p class="small" data-re-range>${part}</p><p class="small muted" data-re-clock>${times}</p>${sound ? html`<p class="small muted">${sound}</p>` : ''}`;
}

/** Milliseconds until the job should be asked about again, or null when it is over (or there is none). */
export function pollDelay(job) {
  if (!job || !ACTIVE.includes(job.status)) return null;
  return job.status === 'running' ? POLL_RUNNING_MS : POLL_WAITING_MS;
}

// ---- drawing ----

function resultHtml(job) {
  const r = job.result;
  if (!r) return '';
  const parts = [];
  if (r.windows) parts.push(`${r.windows.total} ${plural(r.windows.total, 'window', 'windows')} (${r.windows.cached} reused, ${r.windows.rendered} made)`);
  if (typeof r.minutes === 'number') parts.push(`${r.minutes} min`);
  const summary = parts.length ? html`<p class="small muted">${parts.join(' · ')}</p>` : '';
  if (job.mode === 'preview') {
    if (!PREVIEW_URL.test(r.previewUrl ?? '')) return summary;
    const sound = r.range ? rangeHtml(r) : Object.hasOwn(PREVIEW_AUDIO, r.previewAudio) ? html`<p class="small muted">${PREVIEW_AUDIO[r.previewAudio]}</p>` : '';
    return html`${summary}${sound}<div class="phone reel-engine-phone"><video controls preload="metadata" src="${r.previewUrl}"></video></div>`;
  }
  const item = ID.test(r.contentId ?? '') ? html`<a class="btn sm" href="${videoHref(r.contentId)}">${T.openItem}</a>` : '';
  const video = VIDEO_URL.test(r.videoUrl ?? '') ? html` <a class="btn sm" href="${r.videoUrl}" target="_blank" rel="noopener noreferrer">${T.openVideo}</a>` : '';
  return html`${summary}<p>${item}${video}</p>`;
}

function jobHtml(job) {
  if (!job) return '';
  const p = job.progress;
  const bar = job.status === 'running' && p && p.toRender > 0 ? html`<div class="meter"><span data-w="${p.percent ?? 0}"></span></div>` : '';
  const events = (job.events ?? []).slice(-EVENTS_SHOWN);
  const shown = ['failed', 'queued', 'paused'].includes(job.status) && job.message;
  return html`
    <div class="reel-engine-job" data-re-job="${job.id}">
      <p>${badge(job.status)} <strong>${job.mode === 'full' ? T.render : T.preview}</strong> · ${job.reel} · ${jobHeadline(job)}</p>
      ${bar}
      ${shown ? html`<div class="alert ${job.status === 'failed' ? 'danger' : 'warn'}" role="status"><span>${job.message}</span></div>` : ''}
      ${job.status === 'running' && events.length ? html`<ul class="small muted reel-engine-events">${events.map((e) => html`<li>${e.message}</li>`)}</ul>` : ''}
      ${resultHtml(job)}
      ${job.cancellable ? html`<button class="btn sm danger" type="button" data-re-cancel="${job.id}">${T.stop}</button>` : ''}
    </div>`;
}

/**
 * The whole card. status: GET /api/engine-reels/status (null while loading); projects: GET .../projects; picked: { project, spec,
 * onItem } (indexes and a flag the wiring keeps); job: GET .../jobs/:id or null; estimate: POST .../estimate or null.
 */
export function reelEngineView({ status, projects, picked, job, estimate, itemId }) {
  const head = html`<h3 id="reel-engine-heading">${T.title}</h3><p class="small muted">${T.lead}</p>`;
  const wrap = (inner) => html`<section class="card reel-engine" aria-labelledby="reel-engine-heading">${head}${inner}</section>`;
  if (!status) return wrap(html`<p class="muted small">${T.loading}</p>`);
  if (!status.enabled) {
    return wrap(html`<div class="alert info"><span><strong>${T.offTitle}</strong> ${T.offBody} <a href="${settingsHref('reel', { v1: 'production' })}">${T.openSettings}</a></span></div>`);
  }
  if (!status.rootReady) return wrap(html`<div class="alert warn"><span>${T.noRoot}</span></div>`);
  if (!projects.length) return wrap(html`<div class="alert warn"><span>${T.noProjects}</span></div>`);
  const project = projects[picked.project] ?? projects[0];
  const busy = ACTIVE.includes(job?.status);
  const canRender = Boolean(project.importFile);
  return wrap(html`
    <div class="grid g2">
      <label class="field"><span>${T.reelLabel}</span>
        <select data-re-reel>${projects.map((p, i) => html`<option value="${i}"${i === picked.project ? ' selected' : ''}>${p.name}</option>`)}</select></label>
      ${project.specs.length > 1 ? html`<label class="field"><span>${T.specLabel}</span>
        <select data-re-spec>${project.specs.map((s, i) => html`<option value="${i}"${i === picked.spec ? ' selected' : ''}>${s.name}</option>`)}</select></label>` : ''}
    </div>
    ${itemId ? html`<label class="check field small"><input type="checkbox" data-re-onitem${picked.onItem ? ' checked' : ''}><span>${T.onItem}</span></label>` : ''}
    ${canRender ? '' : html`<p class="small muted">${T.noImport}</p>`}
    <fieldset class="reel-engine-range"><legend class="small">${T.rangeLegend}</legend>
      <div class="grid g2">
        <label class="field"><span>${T.rangeFrom}</span><input type="number" min="0" step="0.001" inputmode="decimal" data-re-from value="${picked.from ?? ''}"></label>
        <label class="field"><span>${T.rangeTo}</span><input type="number" min="0" step="0.001" inputmode="decimal" data-re-to value="${picked.to ?? ''}"></label>
      </div>
      <p class="small muted">${T.rangeHint}</p>
    </fieldset>
    <div class="row">
      <button class="btn" type="button" data-re-estimate ${busy ? 'disabled' : ''}>${T.estimate}</button>
      <button class="btn" type="button" data-re-preview ${busy ? 'disabled' : ''}>${T.preview}</button>
      <button class="btn primary" type="button" data-re-render ${busy || !canRender ? 'disabled' : ''}>${T.render}</button>
    </div>
    ${estimate ? html`<p class="small" data-re-estimate-text>${estimateText(estimate)}</p>` : ''}
    <div data-re-job-slot>${jobHtml(job)}</div>`);
}

// ---- wiring ----

/** Mount the card in `slot`. `item` is the Studio item (its id is offered as the place to file a render). Returns a clean-up. */
export function mountReelEngine(slot, item, stillShown = () => true) {
  const picked = { project: 0, spec: 0, onItem: false, from: '', to: '' };
  let status = null;
  let projects = [];
  let job = null;
  let estimate = null;
  let timer = null;
  let closed = false;
  const alive = () => !closed && stillShown() && slot.isConnected;

  const body = (withItem) => {
    const p = projects[picked.project] ?? projects[0];
    return { projectDir: p.projectDir, specFile: (p.specs[picked.spec] ?? p.specs[0]).specFile, ...(withItem && picked.onItem && item?.id ? { contentId: item.id } : {}) };
  };
  let drawnBusy = null; // whether the card was last drawn with its buttons off (a job waiting or running)
  const draw = () => {
    if (!alive()) return;
    drawnBusy = ACTIVE.includes(job?.status);
    remount(slot, reelEngineView({ status, projects, picked, job, estimate, itemId: item?.id ?? null }));
    wire();
  };
  // A poll (every 4 s) redraws only the job part: the folder list, the buttons and an open dropdown are not rebuilt under the cursor.
  // The whole card is drawn again only when the buttons must change (the job starts or ends) or the job part is not there.
  const drawJob = () => {
    if (!alive()) return;
    const jobSlot = slot.querySelector('[data-re-job-slot]');
    if (!jobSlot || ACTIVE.includes(job?.status) !== drawnBusy) return draw();
    remount(jobSlot, jobHtml(job));
    wireJob();
  };
  const schedule = () => {
    clearTimeout(timer);
    const wait = pollDelay(job);
    if (wait !== null && alive()) timer = setTimeout(() => refreshJob().catch(() => schedule()), wait);
  };
  async function refreshJob() {
    if (!job) return;
    job = (await api('GET', `${API}/jobs/${job.id}`)).job;
    drawJob();
    schedule();
  }
  async function start(kind) {
    let send = body(kind === 'render');
    if (kind === 'preview') { // Slice 1A: a part of the reel when From and To are given
      const part = rangeBody(picked.from, picked.to);
      if (part.error) throw new Error(part.error);
      if (part.range) send = { ...send, range: part.range };
    }
    const made = await api('POST', `${API}/${kind}`, send);
    estimate = null;
    job = (await api('GET', `${API}/jobs/${made.job.id}`)).job;
    draw();
    schedule();
  }
  function wire() {
    slot.querySelector('[data-re-reel]')?.addEventListener('change', (e) => { picked.project = Number(e.target.value); picked.spec = 0; estimate = null; draw(); });
    slot.querySelector('[data-re-spec]')?.addEventListener('change', (e) => { picked.spec = Number(e.target.value); estimate = null; draw(); });
    slot.querySelector('[data-re-onitem]')?.addEventListener('change', (e) => { picked.onItem = e.target.checked; });
    slot.querySelector('[data-re-from]')?.addEventListener('input', (e) => { picked.from = e.target.value; });
    slot.querySelector('[data-re-to]')?.addEventListener('input', (e) => { picked.to = e.target.value; });
    slot.querySelector('[data-re-estimate]')?.addEventListener('click', (e) => act(e.currentTarget, async () => {
      estimate = await api('POST', `${API}/estimate`, { ...body(false), mode: 'full' });
      draw();
    }));
    slot.querySelector('[data-re-preview]')?.addEventListener('click', (e) => act(e.currentTarget, () => start('preview'), T.started));
    slot.querySelector('[data-re-render]')?.addEventListener('click', (e) => act(e.currentTarget, () => start('render'), T.started));
    wireJob();
  }
  function wireJob() {
    slot.querySelector('[data-re-cancel]')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      return act(btn, async () => {
        await api('POST', `${API}/jobs/${btn.dataset.reCancel}/cancel`, {});
        await refreshJob();
      });
    });
  }

  (async () => {
    status = await api('GET', `${API}/status`);
    if (status.enabled && status.rootReady) projects = (await api('GET', `${API}/projects`)).projects;
    const latest = status.jobs.find((j) => ACTIVE.includes(j.status)) ?? status.jobs[0] ?? null;
    job = latest ? (await api('GET', `${API}/jobs/${latest.id}`)).job : null;
    draw();
    schedule();
  })().catch((err) => {
    if (alive()) mount(slot, html`<div class="alert danger"><span>${T.loadFailed}: ${err.message}</span></div>`);
  });
  draw();

  return () => {
    closed = true;
    clearTimeout(timer);
  };
}

/** The card in its own dialog (the video page's "3D reel" button). */
export function openReelEngine(item) {
  let stop = null;
  modal(T.dialogTitle, html`<p>${T.needsFolder}</p><div data-re-card></div>`.toString(), {
    wide: true,
    onMount: (el) => { stop = mountReelEngine(el.querySelector('[data-re-card]'), item); },
    onClose: () => stop?.(),
  });
}
