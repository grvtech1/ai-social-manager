// App v5 (UI3 Settings slice C2, personalization): the group's calls to the existing API (src/web/api-voice-ref.js, api-content.js, api-core.js,
// api-animated.js and the settings route). No new endpoint and no new request shape. `request(method, path, body)` is the Settings screen's own: it is v2's
// transport (the page's CSRF header, timeouts), so nothing here ever calls fetch itself. `upload(method, path, file, { raw, headers })` is the same function
// asked for a raw body: one request, the file as it is. The requests are built by personal.model.js (a name that is not on its lists builds none); a
// missing request sends nothing.

/** GET one path. */
export const get = (request, path) => request('GET', path);

/** Sends a request built by the model. */
export const send = (request, req) => (req ? request(req.method, req.path, req.body) : Promise.resolve(null));

/** Sends a built upload request with the file as its body: one request, with the content type the model chose. */
export const sendFile = (upload, req, file) => (req ? upload(req.method, req.path, file, { raw: true, headers: req.headers }) : Promise.resolve(null));
