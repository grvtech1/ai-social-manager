// The one door from v2 to the v1 helpers (plan 3): html/raw/esc/mount/remount/act plus what the shell needs
// (state, toast, modal), and v2's api. A v2 module imports these from here, never from /js/lib.js, so deleting v1 (P10)
// is a change to this file. lib.js reads `document` when it loads: pure v2 modules (routes, route-parse, the
// router core, strings) must not import this file, so they stay testable with node --test.
import { ApiError } from '../../js/lib.js';
import { createTransport, withTimeout } from './request.js';

export { html, raw, esc, mount, remount, act, state, toast, modal } from '../../js/lib.js';
// every v2 request has a time limit (core/request.js): reads 15 s, writes 30 s, uploads and long jobs none
const csrf = document.querySelector('meta[name="csrf-token"]')?.content ?? '';
export const api = withTimeout(createTransport({ ApiError, csrf }));
