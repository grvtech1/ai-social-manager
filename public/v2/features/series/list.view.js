// Phase 1: HTML generators for the Series list page. Pure functions; no DOM side-effects.
// All text comes from STRINGS — no inline Hinglish.
import { STRINGS } from '../../strings/en.js';
import { loading, error } from '../../ui/state.js';

const T = STRINGS.series;

// 1 Dec: the shared states, like every v2 page — no extra live region (the page keeps exactly two; v2-live-regions test)
/** Loading state HTML. */
export function loadingHtml() {
  return String(loading({ shape: 'list' }));
}

/** Load-failed state HTML (the Retry button carries data-action="retry"). */
export function loadFailedHtml(why) {
  return String(error({ what: why ? `${T.loadFailed} ${why}` : T.loadFailed, retryAction: 'retry' }));
}

/** Empty state HTML when no episodes are registered. */
export function emptyHtml() {
  return `
<div class="sr-empty">
  <p class="sr-empty__title">${escHtml(T.empty.title)}</p>
  <p class="sr-empty__body">${escHtml(T.empty.body)}</p>
</div>`;
}

/**
 * Disk band HTML. Shows a one-line warning only when band is 'low' or 'critical'.
 * @param {{ scratchFreeGB?: number, workFreeGB?: number, band: string } | null} disk
 */
export function diskBandHtml(disk) {
  if (!disk || disk.band === 'ok') return '';
  const freeGB = disk.scratchFreeGB ?? disk.workFreeGB ?? null;
  const freeStr = freeGB !== null ? `${freeGB} GB free` : 'low disk space';
  const bandClass = disk.band === 'critical' ? 'sr-disk--critical' : 'sr-disk--low';
  return `
<div class="sr-disk ${escAttr(bandClass)}" role="alert">
  ${disk.band === 'critical' ? 'Critical: ' : 'Low disk: '}${escHtml(freeStr)}.
  <a href="#/series/free-space" class="sr-disk__link" data-action="free-space">Free space for takes</a>
</div>`;
}

/**
 * Series list HTML.
 * @param {object[]} episodes  Array of episode rows from the API (with stage derived by readiness or null).
 * @param {object[]} addable   Array of addable folders { reel_rel, manifest }.
 * @param {boolean}  isLaptop  Whether to show write controls (Add episode button).
 * @param {{ scratchFreeGB?: number, workFreeGB?: number, band: string } | null} [disk]  Disk status from /api/riso/status.
 */
export function listHtml(episodes, addable, isLaptop, disk = null) {
  const hasEpisodes = episodes && episodes.length > 0;
  return `
<div class="sr-page">
  ${diskBandHtml(disk)}
  <div class="sr-header">
    <h1 class="sr-header__title">${escHtml(T.title)}</h1>
    ${isLaptop && addable?.length ? `<button class="sr-header__add pp-btn pp-btn--primary" type="button" data-action="add-episode" aria-expanded="false">${escHtml(T.addEpisode)}</button>` : ''}
  </div>
  ${!hasEpisodes ? emptyHtml() : `
  <table class="sr-table" aria-label="${escHtml(T.strip)}">
    <thead>
      <tr>
        <th scope="col">${escHtml(T.columns.episode)}</th>
        <th scope="col">${escHtml(T.columns.title)}</th>
        <th scope="col">${escHtml(T.columns.stage)}</th>
        <th scope="col"><span class="sr-only">${escHtml(T.columns.action)}</span></th>
      </tr>
    </thead>
    <tbody>
      ${episodes.map(episodeRowHtml).join('')}
    </tbody>
  </table>`}
</div>`;
}

function episodeRowHtml(ep) {
  const epLabel = ep.number ? `Ep.${ep.number}` : ep.reel_rel;
  return `
<tr class="sr-row" data-id="${escAttr(ep.id)}">
  <td class="sr-row__ep">${escHtml(epLabel)}</td>
  <td class="sr-row__title">${escHtml(ep.title ?? ep.reel_rel)}</td>
  <td class="sr-row__stage">${escHtml(ep._stageLabel ?? '—')}</td>
  <td class="sr-row__action">
    <a href="#/series/${escAttr(ep.id)}" class="pp-btn sr-row__open">${escHtml(T.open)}</a>
  </td>
</tr>`;
}

// ---- helpers ----

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escAttr(s) {
  return String(s ?? '').replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));
}
