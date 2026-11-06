// R4-V2 P6-BRIDGES: Inbox "More tools": the v1 community page (corrections, Comment to DM, paste comments, make a topic, AI compare) mounted
// inside the new Inbox. mountLegacy(hostEl, { view }) -> { ready, destroy }; view is 'community' (the only one).
import { mountLegacyView, loaderFor, refuse } from './legacy-mount.js';
import { STRINGS as S } from '../../strings/en.js';

const IMPORTS = Object.freeze({ community: () => import('../../../js/views/community.js') });

export function mountLegacy(hostEl, { view = 'community' } = {}, deps = {}) {
  const load = Object.hasOwn(IMPORTS, view) ? loaderFor(IMPORTS, view, deps) : refuse(S.bridges.badView);
  return mountLegacyView(hostEl, { name: 'community', load }, deps);
}
