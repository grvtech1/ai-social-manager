// Phase 7: "Free space for takes" page (laptop only). Lists the voice runs the app downloaded, with their
// size; a run that is still in use cannot be chosen. Deleting removes only the .wav takes of the chosen runs.
// No inline styles or handlers (CSP): data-action buttons, one delegated listener in series.route.js.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** @param {{ runs: Array<{runId:string, episodeTitle:string|null, sizeMB:number, inUse:boolean}>, laptop: boolean }} opts */
export function freeSpaceHtml({ runs = [], laptop }) {
  const back = `<a class="sr-back" href="#/series">Back to Series</a>`;
  if (!laptop) return `<div class="sr-page">${back}<p class="se-phone-hint">Free space on the laptop.</p></div>`;
  if (!runs.length) {
    return `<div class="sr-page">${back}<h1 class="sr-header__title">Free space for takes</h1>
<p class="se-step-hint">No downloaded voice takes to free.</p></div>`;
  }
  const totalMB = runs.filter((r) => !r.inUse).reduce((n, r) => n + (Number(r.sizeMB) || 0), 0);
  const rows = runs.map((r) => `
  <tr class="sr-free__row${r.inUse ? ' sr-free__row--inuse' : ''}">
    <td><input type="checkbox" class="sr-free__pick" data-run-id="${esc(r.runId)}" aria-label="Choose ${esc(r.runId)}"${r.inUse ? ' disabled' : ''} /></td>
    <td>${esc(r.episodeTitle ?? 'Unknown episode')}</td>
    <td class="sr-free__mono">${esc(r.runId)}</td>
    <td>${esc(String(r.sizeMB))} MB</td>
    <td>${r.inUse ? 'In use' : 'Can be freed'}</td>
  </tr>`).join('');
  return `
<div class="sr-page">
  ${back}
  <h1 class="sr-header__title">Free space for takes</h1>
  <p class="se-step-hint">Deletes only the voice takes (.wav) of the runs you choose. Runs in use are locked. Up to ${esc(String(Math.round(totalMB)))} MB can be freed.</p>
  <table class="sr-free__table" aria-label="Downloaded voice runs">
    <thead><tr><th>Choose</th><th>Episode</th><th>Run</th><th>Size</th><th>State</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <button class="btn btn-danger" type="button" data-action="free-selected">Delete the chosen takes</button>
  <p class="sr-free__result" role="status" aria-live="polite"></p>
</div>`;
}
