// App v5 (UI3 Settings slice C1): the Accounts group's calls to the existing API (src/web/api-growth.js, api-fb-switch.js, api-phone.js and
// api-automation.js). No new endpoint and no new request shape. `request(method, path, body)` is the Settings screen's own: it is v2's transport
// (the page's CSRF header, timeouts), so nothing here ever calls fetch itself. The requests are built by the model files (a name that is not on their
// lists builds none); a missing request sends nothing.
import { FB_PATHS } from './accounts.fb.model.js';

/** The four reads of the group. The phone access and Telegram reads are laptop only (the app refuses them to a phone, so a phone never asks). */
export const READ_PATHS = Object.freeze({ accounts: '/api/accounts', fb: FB_PATHS.status, phone: '/api/phone', telegram: '/api/telegram' });

/** GET one path. */
export const read = (request, path) => request('GET', path);

/** Sends a request built by the model files. `body` replaces the request's own body (a pasted token is passed this way, once). */
export const send = (request, req, body) => (req ? request(req.method, req.path, body === undefined ? req.body : body) : Promise.resolve(null));
