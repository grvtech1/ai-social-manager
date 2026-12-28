// The one door from v2 to the v1 helpers (plan 3): html/raw/esc/mount/remount/act plus what the shell needs
// (state, toast, modal), and v2's api. A v2 module imports these from here, never from /js/lib.js, so deleting v1 (P10)
// is a change to this file. lib.js reads `document` when it loads: pure v2 modules (routes, route-parse, the
// router core, strings) must not import this file, so they stay testable with node --test.
import { ApiError } from '../../js/lib.js';
import { createUpload } from '../../js/upload.js';
import { createTransport, withTimeout } from './request.js';

export { html, raw, esc, mount, remount, act, state, toast, modal } from '../../js/lib.js';
// a v2 read stops after 15 s; a write is never cut off, since the laptop would carry on with it (core/request.js)
let token = document.querySelector('meta[name="csrf-token"]')?.content ?? '';
const csrf = () => token;
/** The token of the app as it runs now: it makes a new one at each start (v5/ui/signed-out.js). */
export const setToken = (next) => { token = next; };
// a look can listen to every refused request; the caller gets the error as before
let refused = () => {};
export const onRefused = (fn) => { refused = fn; };
// the server's sentences as this page says them: the words stay as they came unless a look hands over its own (v5/app.js)
let errorWords = (text) => text;
export const setErrorWords = (words) => { errorWords = words; };
export const api = withTimeout(createTransport({ ApiError, csrf, words: (text) => errorWords(text), refused: (err) => refused(err) }));
/** A file he chose, with its progress (js/upload.js): a write, so it has no time limit; it can be stopped with { signal }. */
const upload = createUpload({ ApiError, csrf, words: (text) => errorWords(text) });
export const apiUpload = (...args) => upload(...args).catch((err) => { refused(err); throw err; });
