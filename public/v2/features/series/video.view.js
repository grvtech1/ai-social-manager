// Phase 3B: HTML generators for the render step video player. Pure functions; no DOM side-effects.
// Shows the mp4 player and gate results for a done render step.
// Simple English labels (no Hinglish in app UI).

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escAttr = (s) => String(s ?? '').replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' }[c]));

/**
 * Video player HTML for a done render step.
 * @param {{ stepId: string, episodeTitle?: string }} opts
 */
export function videoPlayerHtml({ stepId, episodeTitle = '' }) {
  const src = `/api/riso/steps/${escAttr(stepId)}/video`;
  return `
<div class="sr-video">
  <div class="sr-video__header">
    <h2 class="sr-video__title">Render ready${episodeTitle ? ': ' + escHtml(episodeTitle) : ''}</h2>
  </div>
  <video
    class="sr-video__player"
    src="${src}"
    controls
    playsinline
    preload="metadata"
    style="width:100%;max-width:540px;border-radius:8px;"
    aria-label="Rendered video${episodeTitle ? ' for ' + escHtml(episodeTitle) : ''}"
  >
    Your browser does not support the video element.
    <a href="${src}" download>Download the video</a>
  </video>
  <div class="sr-video__actions">
    <button class="pp-btn pp-btn--ghost" data-action="cancel-render" data-step-id="${escAttr(stepId)}">
      Cancel
    </button>
  </div>
</div>`;
}

/**
 * Gate results HTML.
 * @param {{ gates: object, allOk: boolean, failed: string[] }} gateResult
 */
export function gateResultHtml({ gates = {}, allOk = false, failed = [] }) {
  const rows = Object.entries(gates).map(([name, g]) => `
  <tr class="sr-gate__row sr-gate__row--${g.ok ? 'pass' : 'fail'}">
    <td class="sr-gate__name">${escHtml(name)}</td>
    <td class="sr-gate__status">${g.ok ? 'Pass' : 'Fail'}</td>
    <td class="sr-gate__msg">${escHtml(g.message || '')}</td>
  </tr>`).join('');
  return `
<div class="sr-gate">
  <h3 class="sr-gate__heading">${allOk ? 'All quality checks passed' : 'Quality check failed'}</h3>
  ${!allOk ? `<p class="sr-gate__summary">${escHtml(failed.join('; '))}</p>` : ''}
  <table class="sr-gate__table" aria-label="Gate results">
    <thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</div>`;
}

/**
 * Render-in-progress HTML with a cancel button.
 * @param {{ stepId: string, progress?: { done: number, total: number } | null }} opts
 */
export function renderProgressHtml({ stepId, progress = null }) {
  const pct = progress && progress.total > 0
    ? Math.round((progress.done / progress.total) * 100) : null;
  return `
<div class="sr-render-progress">
  <p class="sr-render-progress__status">Rendering${pct !== null ? ` — ${pct}%` : '…'}</p>
  ${pct !== null ? `<progress class="sr-render-progress__bar" value="${pct}" max="100" aria-label="Render progress ${pct}%"></progress>` : ''}
  <button class="pp-btn pp-btn--ghost" data-action="cancel-render" data-step-id="${escAttr(stepId)}">
    Cancel
  </button>
</div>`;
}
