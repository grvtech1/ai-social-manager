// R4-V2 P6-BRIDGES: Inbox "More tools": the v1 community page (corrections, Comment to DM, paste comments, make a topic, AI compare) mounted
// inside the new Inbox. mountLegacy(hostEl, { view }) -> { ready, destroy }; view is 'community' (the only one).
import { mountLegacyView, loaderFor, refuse } from './legacy-mount.js';
import { startPhoneLayout } from './inbox.phone.js';
import { STRINGS as S } from '../../strings/en.js';

const IMPORTS = Object.freeze({ community: () => import('../../../js/views/community.js') });

export function mountLegacy(hostEl, { view = 'community' } = {}, deps = {}) {
  const load = Object.hasOwn(IMPORTS, view) ? loaderFor(IMPORTS, view, deps) : refuse(S.bridges.badView);
  // on a phone the long page is folded once it has drawn, and again each time it repaints (deps.phone: tests)
  return mountLegacyView(hostEl, { name: 'community', load, after: (page) => startPhoneLayout(page, deps.phone) }, deps);
}
