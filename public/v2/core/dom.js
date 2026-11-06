// The one door from v2 to the v1 helpers (plan 3): html/raw/esc/mount/remount/act plus what the shell needs
// (api, state, toast, modal). A v2 module imports these from here, never from /js/lib.js, so deleting v1 (P10)
// is a change to this file. lib.js reads `document` when it loads: pure v2 modules (routes, route-parse, the
// router core, strings) must not import this file, so they stay testable with node --test.
export { html, raw, esc, mount, remount, act, api, state, toast, modal } from '../../js/lib.js';
