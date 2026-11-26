// R4-V2 P6-BRIDGES: Videos "More tools": the v1 studio detail (Reject with a reason, Regenerate with instructions, Cancel item, AI compare, Feedback,
// the Full-AI panel, hook check, shot sheet, manual post and export, variant, animated render, screen tutorial, AI clips, own assets, covers)
// mounted inside the new Videos pages. mountLegacy(hostEl, { view, params }) -> { ready, destroy }; view is 'detail' (the only one) with params.id.
// A video id is checked before anything is imported (it ends up in an API path).
import { mountLegacyView, loaderFor, refuse } from './legacy-mount.js';
import { VIDEO_ID } from './bridges.rows.js';
import { STRINGS as S } from '../../strings/en.js';

const IMPORTS = Object.freeze({ studio: () => import('../../../js/views/studio.js') });

export function mountLegacy(hostEl, { view = 'detail', params = {} } = {}, deps = {}) {
  const base = { name: 'studio', load: loaderFor(IMPORTS, 'studio', deps) };
  if (view === 'detail' && VIDEO_ID.test(String(params?.id ?? ''))) {
    const pass = params?.tab ? { tab: String(params.tab) } : undefined;
    return mountLegacyView(hostEl, { ...base, rest: [String(params.id)], ...(pass ? { params: pass } : {}) }, deps);
  }
  return mountLegacyView(hostEl, { ...base, load: refuse(view === 'detail' ? S.bridges.badVideo : S.bridges.badView) }, deps);
}
