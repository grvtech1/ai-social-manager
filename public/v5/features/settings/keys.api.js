// App v5 (UI3 Settings slice C1, keys): the keys' calls to the existing API (src/web/api-core.js: GET /api/secrets, PUT and DELETE /api/secrets/:name).
// No new endpoint and no new request shape. `request(method, path, body)` is the Settings screen's own (v2's transport: the page's CSRF header,
// timeouts), so nothing here ever calls fetch itself. The requests are built by keys.model.js (a name that is not on its list builds none).

export const KEYS_PATH = '/api/secrets';

/** GET the list of keys: which are saved and when. The app never sends a value. */
export const readSecrets = (request) => request('GET', KEYS_PATH);

/** Sends a request built by keys.model.js. `body` is the pasted key of a save ({ value }), passed once; a missing request sends nothing. */
export const sendKey = (request, req, body) => (req ? request(req.method, req.path, body) : Promise.resolve(null));
