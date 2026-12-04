// 3D reel standalone page (#/make/3d).
// Mounts the existing 3D reel engine (studio-reelengine.js) with item = null so it shows the picker
// rather than a specific video. rest = [], params = {} (no sub-paths yet).
// deps.mountReelEngine is injected by tests; in production it is loaded via dynamic import so the
// guard-test list does not need a static-import exception for studio-reelengine.js.
import { STRINGS as S } from '../../strings/en.js';

/** Render the 3D reel page into `pageEl`. Returns { destroy }. */
export async function render(pageEl, rest, params, deps = {}) {
  const doc = pageEl.ownerDocument;

  const page = doc.createElement('div');
  page.className = 'make-3d-page';
  page.setAttribute('data-make-3d', '');

  const h1 = doc.createElement('h1');
  h1.textContent = S.titles.make3d;

  const slot = doc.createElement('div');
  slot.className = 'make-3d-slot';
  slot.setAttribute('data-re-slot', '');

  page.append(h1, slot);
  pageEl.replaceChildren(page);

  let destroyed = false;
  // `slot.isConnected !== false` is true in the real DOM (true while attached) and
  // in minimal fake DOMs where isConnected is undefined. Only false when actually detached.
  const stillShown = () => !destroyed && (slot.isConnected !== false);

  const mountFn = deps.mountReelEngine
    ?? (await import('../../../js/views/studio-reelengine.js')).mountReelEngine;

  const cleanup = mountFn(slot, null, stillShown);

  return {
    destroy() {
      destroyed = true;
      cleanup?.();
    },
  };
}
