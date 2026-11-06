// R4-V2 P6-BRIDGES: Image posts "More tools": the v1 posts page mounted inside the new Image posts pages.
//   view 'list'   : the new-post form, daily draft settings (v1 drawList)
//   view 'detail' : one post with params.id: photo slides, Comment to DM, the Facebook post and the nested slide parts (v1 drawDetail)
// mountLegacy(hostEl, { view, params }) -> { ready, destroy }. A post id is checked before anything is imported (it ends up in an API path).
import { mountLegacyView, loaderFor, refuse } from './legacy-mount.js';
import { STRINGS as S } from '../../strings/en.js';

const IMPORTS = Object.freeze({ posts: () => import('../../../js/views/posts.js') });
const POST_ID = /^[A-Za-z0-9][\w-]{0,79}$/;

export function mountLegacy(hostEl, { view = 'list', params = {} } = {}, deps = {}) {
  const base = { name: 'posts', load: loaderFor(IMPORTS, 'posts', deps) };
  if (view === 'list') return mountLegacyView(hostEl, { ...base, rest: [] }, deps);
  if (view === 'detail' && POST_ID.test(String(params?.id ?? ''))) return mountLegacyView(hostEl, { ...base, rest: [String(params.id)] }, deps);
  return mountLegacyView(hostEl, { ...base, load: refuse(view === 'detail' ? S.bridges.badPost : S.bridges.badView) }, deps);
}
