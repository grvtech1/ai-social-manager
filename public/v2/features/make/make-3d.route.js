// 3D reel standalone page (#/make/3d).
// Renders the 3D reel studio interface. Phase 1: a placeholder that links to the existing 3D engine.
// rest = [], params = {} (the route has no sub-paths yet).
import { STRINGS as S } from '../../strings/en.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Render the 3D reel page into `pageEl`. Returns { destroy }. */
export async function render(pageEl, rest, params) {
  pageEl.innerHTML = `<div class="make-3d-page" data-make-3d>
    <h1>${esc(S.titles.make3d)}</h1>
    <p class="make-3d-intro">${esc(S.chooser?.make3d?.hint ?? '3D reel from a reel folder')}</p>
  </div>`;
  return { destroy: () => { pageEl.innerHTML = ''; } };
}
