// R4-V2 P6-BRIDGES: Ideas "More tools": the v1 research page (Add URL, Trending, Evidence, Sources, Competitor watch, All topics)
// mounted inside the new Ideas page. mountLegacy(hostEl, { view }) -> { ready, destroy }; view is 'research' (the only one).
import { mountLegacyView, loaderFor, refuse } from './legacy-mount.js';
import { STRINGS as S } from '../../strings/en.js';

const IMPORTS = Object.freeze({ research: () => import('../../../js/views/research.js') });

export function mountLegacy(hostEl, { view = 'research' } = {}, deps = {}) {
  const load = Object.hasOwn(IMPORTS, view) ? loaderFor(IMPORTS, view, deps) : refuse(S.bridges.badView);
  return mountLegacyView(hostEl, { name: 'research', load }, deps);
}
