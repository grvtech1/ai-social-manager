// R4-V2 F1: which interface a browser gets. Two shells exist (1 = the classic pages, 2 = the new frame); a browser
// chooses with /?ui=1|2, which sets the `ui` cookie, and the `ui.version` setting decides for a browser with no cookie.
// Pure helpers: the only value that ever reaches a header or a file choice is 1 or 2.
import { readCookie } from './session.js';

export const UI_COOKIE = 'ui';
const UI_COOKIE_MAX_AGE = 31_536_000; // one year, in seconds

/** 1 or 2 for the exact values 1, 2, '1' and '2'; anything else (including '2x', '', '../x', undefined) is null. */
export function parseUi(value) {
  if (value === 1 || value === '1') return 1;
  if (value === 2 || value === '2') return 2;
  return null;
}

/** The raw `ui` cookie of a request (not yet checked: give it to parseUi or pickShell), or null. */
export const readUiCookie = (req) => readCookie(req, UI_COOKIE);

/** The Set-Cookie value for a chosen interface. Same flags as the app's own cookies; Secure on the phone's HTTPS name. */
export function uiCookie(value, { secure = false } = {}) {
  const ui = parseUi(value);
  if (ui === null) throw new TypeError('The ui cookie takes 1 or 2');
  return `${UI_COOKIE}=${ui}; Path=/; Max-Age=${UI_COOKIE_MAX_AGE}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/** The cookie wins, else the setting, else 1. A cookie or setting that is not 1 or 2 counts as absent. */
export function pickShell({ cookie, setting } = {}) {
  return parseUi(cookie) ?? parseUi(setting) ?? 1;
}
