// Pure: no DOM, no imports (plan X13). The one place a v2 address is taken apart and put back together.
// '#/studio/abc?tab=qc'  ->  { name: 'studio', rest: ['abc'], params: { tab: 'qc' } }

/**
 * Parses a location hash. An empty hash ('', '#', '#/') is the home route (name ''). A fragment that is not
 * a route ('#view', the skip link) returns null so the router leaves it alone. Path parts are kept exactly as
 * written (v1 did the same): an id is never decoded into something that could read as a path.
 */
export function parseHash(hash) {
  const h = String(hash ?? '');
  if (h !== '' && h !== '#' && !h.startsWith('#/')) return null;
  const body = h.replace(/^#\/?/, '');
  const q = body.indexOf('?');
  const path = q < 0 ? body : body.slice(0, q);
  const qs = q < 0 ? '' : body.slice(q + 1);
  const [name = '', ...rest] = path.split('/');
  return { name, rest: rest.filter(Boolean), params: Object.fromEntries(new URLSearchParams(qs)) };
}

/** The inverse: '#/name/rest...?qs'. An empty `params` adds no '?'. */
export function formatHash({ name, rest = [], params = {} }) {
  const qs = new URLSearchParams(params).toString();
  return `#/${[name, ...rest].join('/')}${qs ? `?${qs}` : ''}`;
}
