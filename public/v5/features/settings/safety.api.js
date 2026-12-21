// App v5 (UI3 Settings slice B1): the Safety panel's calls to the existing API (src/web/api-core.js). No new endpoint, no new request shape.
// `request(method, path, body)` is the Settings screen's own (v2's transport with CSRF and timeouts, errors in plain words).
import { OPS_PATH } from './safety.model.js';

/** GET /api/ops -> the app's answer (the model reads it: a damaged one is "unknown"). */
export const loadOps = (request) => request('GET', OPS_PATH);

/** Sends a request built by safety.model.js requestOf (a stop, a release, a pause or a resume). A missing request sends nothing. */
export const sendChange = (request, req) => (req ? request(req.method, req.path, req.body) : Promise.resolve(null));
