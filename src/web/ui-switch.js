// R4-V2 F1: which interface a browser gets. Three shells exist (1 = the classic pages, 2 = the new frame, 3 = the new screens);
// a browser chooses with /?ui=1|2|3, which sets the `ui` cookie, and the `ui.version` setting decides for a browser with no cookie.
// Small helpers (node only, no package): the only value that ever reaches a header or a file choice is 1, 2 or 3.
import fs from 'node:fs';
import path from 'node:path';
import { readCookie } from './session.js';

export const UI_COOKIE = 'ui';
const UI_COOKIE_MAX_AGE = 31_536_000; // one year, in seconds

// App v5 P1A: the third interface (the v5 storyboard app). Each interface's shell file, relative to public/.
export const SHELLS = Object.freeze({ 1: 'index.html', 2: 'v2/index.html', 3: 'v5/index.html' });

/** 1, 2 or 3 for the exact values 1, 2, 3, '1', '2' and '3'; anything else (including '2x', '', '../x', undefined) is null. */
export function parseUi(value) {
  if (value === 1 || value === '1') return 1;
  if (value === 2 || value === '2') return 2;
  if (value === 3 || value === '3') return 3;
  return null;
}

/** The raw `ui` cookie of a request (not yet checked: give it to parseUi or pickShell), or null. */
export const readUiCookie = (req) => readCookie(req, UI_COOKIE);

/** The Set-Cookie value for a chosen interface. Same flags as the app's own cookies; Secure on the phone's HTTPS name. */
export function uiCookie(value, { secure = false } = {}) {
  const ui = parseUi(value);
  if (ui === null) throw new TypeError('The ui cookie takes 1, 2 or 3');
  return `${UI_COOKIE}=${ui}; Path=/; Max-Age=${UI_COOKIE_MAX_AGE}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/**
 * The cookie wins, else the setting, else 1. A cookie or setting that is not 1, 2 or 3 counts as absent.
 * `setting` may be a function: it is called only when the cookie did not decide.
 */
export function pickShell({ cookie, setting } = {}) {
  const chosen = parseUi(cookie);
  if (chosen !== null) return chosen;
  return parseUi(typeof setting === 'function' ? setting() : setting) ?? 1;
}

/** ui.version from the settings reader (`getSettings()`); if it cannot be read: undefined (so interface 1) and a warning. */
export function uiSettingFrom(getSettings, log) {
  try {
    return getSettings().ui?.version;
  } catch (err) {
    log?.warn('ui.version could not be read; serving interface 1', { error: err.message });
    return undefined;
  }
}

// Where the switch to the older look may open it (row 1.2): a name from this list, and for a video an id of one fixed shape.
// Nothing else of the request reaches the Location header.
const VIDEO_ID = /^[A-Za-z0-9_-]{1,64}$/;
const OLDER_PLACES = new Map([
  ['video', (id) => (VIDEO_ID.test(id) ? `/#/videos/${id}` : '/')],
  ['posts', () => '/#/posts'],
  ['settings', () => '/#/settings'],
]);

/** The Location of a switch: "/" unless look 2 was asked for with a known `to` (and, for a video, a well-formed `id`). */
export function switchTarget(choice, params) {
  const place = choice === 2 ? OLDER_PLACES.get(params.get('to')) : undefined;
  return place ? place(params.get('id') ?? '') : '/';
}

/**
 * May this request switch the interface? Yes when the browser says it came from a typed address or a bookmark
 * (Sec-Fetch-Site: none) or from this same site (same-origin), or sends no such header (curl, older browsers).
 * A link followed from another site ("cross-site", "same-site") is ignored, so no page can flip it by a link.
 */
export function switchAllowed(req) {
  const site = req.headers['sec-fetch-site'];
  return site === undefined || site === 'none' || site === 'same-origin';
}

const realPath = (p) => {
  try {
    return fs.realpathSync.native(path.resolve(p));
  } catch {
    return null;
  }
};
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * `isShell(file)`: does this path lead to the shell file (public/v2/index.html)? Decided by the real path, so every spelling
 * the file system accepts (double or trailing slash, other case, 8.3 short names, ::$DATA and ::$INDEX_ALLOCATION streams, ..)
 * is recognised. The shell's real path is found when first possible (the file may be laid after the app started); until
 * then nothing matches.
 */
export function sameFileAs(shellFile) {
  let shell = null;
  return (file) => {
    shell ??= realPath(shellFile);
    if (shell === null) return false;
    const real = realPath(file);
    return real !== null && fold(real) === fold(shell);
  };
}
