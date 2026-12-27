// App v5: the address that opens the older look at the same thing he is on (row 1.2). The route table says which screens have one.
// Pure: no DOM. The server checks again (src/web/ui-switch.js): only a name from its own list and an id of this shape are used.
import { parseHash } from '../../v2/core/route-parse.js';
import { ROUTES } from './routes.js';

const VIDEO_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** '/?ui=2&to=video&id=<id>' on a screen of one video, '/?ui=2&to=<page>' where the route names a page, else ''. */
export function olderHref(hash, routes = ROUTES) {
  const at = parseHash(hash);
  const route = at && Object.hasOwn(routes, at.name) ? routes[at.name] : null;
  if (route?.video) return VIDEO_ID.test(at.rest[0] ?? '') ? `/?ui=2&to=video&id=${at.rest[0]}` : '';
  return route?.older ? `/?ui=2&to=${route.older}` : '';
}
