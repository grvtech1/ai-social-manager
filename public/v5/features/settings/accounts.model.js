// App v5 (UI3 Settings slice C1): Settings > Accounts, the pure side. The three platform cards act through the older screen's own calls
// (GET /api/accounts, POST /api/accounts/<platform>/connect | disconnect | token, POST /api/accounts/instagram/reset-trial-ineligible).
// This file decides what the page may show and send:
//   - an account is "connected" only when the app said exactly "connected"; a missing or damaged answer is "not known", never "connected";
//   - only the fields the page needs are copied from the app's answer (its error text, tokens and every other field never come through);
//   - the requests are fixed: a platform or a name that is not on the lists sends nothing, and a phone is offered no action at all;
//   - a pasted token is checked here without ever being repeated, and is never part of any state or sentence;
//   - the words of an error come from its code, never from the app's own sentence.
// Pure: no DOM, no network, no timers.
import { accounts as S } from '../../strings/en.accounts.js';
import { errorKind } from './safety.model.js';

export { errorKind };

export const PLATFORM_IDS = Object.freeze(['youtube', 'instagram', 'facebook']);
/** The parts of this group a link may bring into view (#/settings/accounts?field=<part>): looked up in a Map, never as a property. */
export const PART_IDS = Object.freeze([...PLATFORM_IDS, 'facebook-switch', 'phone', 'telegram']);
const PLATFORMS = new Map(PLATFORM_IDS.map((id) => [id, id]));
const PARTS = new Map(PART_IDS.map((id) => [id, id]));
const SIGN_IN = new Set(['youtube', 'instagram']);
const TOKEN = new Set(['instagram', 'facebook']);
const MAX_NAME = 120;
const MAX_PAGE_NAME = 100;
export const MAX_PAGES = 100; // as many as the app reads from the login (src/publishing/facebook.js)
const MAX_TOKEN = 4096;
const SOON_DAYS = 3;
const DAY_MS = 86_400_000;
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const REELS_WAYS = new Set(Object.keys(S.platforms.reelsWay)); // how Instagram Reels leave this PC, as the app says it
const SECURE_ADDRESS = /^https:\/\/[^\s"'<>]+$/i;

export const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const secureAddress = (v) => (typeof v === 'string' && SECURE_ADDRESS.test(v) ? v : null);

/**
 * The host of a secure address that has no user name, no password, no port and no backslash, else null. The host is the one the address NAMES (a
 * look-alike such as facebook.com.example.test or example.test/?u=facebook.com is a different host), and it is read by the platform's own parser.
 */
function secureHost(v) {
  if (!secureAddress(v) || v.includes('\\')) return null;
  const authority = v.replace(/^https:\/\//i, '').split(/[/?#]/, 1)[0];
  if (authority.includes('@') || authority.includes(':')) return null;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url.hostname : null;
  } catch {
    return null;
  }
}

/** The link of a Facebook Page: only facebook.com or a subdomain of it (www., m.), else null. */
export function pageAddress(v) {
  const host = secureHost(v);
  return host !== null && (host === 'facebook.com' || host.endsWith('.facebook.com')) ? v : null;
}

/**
 * The sign-in address of a platform: only the host the app itself builds for it (src/publishing/youtube.js: accounts.google.com; src/publishing/instagram.js:
 * www.instagram.com). Facebook has no sign-in address (its Page is connected with a pasted token).
 */
const SIGN_IN_HOSTS = new Map([['youtube', 'accounts.google.com'], ['instagram', 'www.instagram.com']]);
export function signInAddress(platform, v) {
  const want = typeof platform === 'string' ? SIGN_IN_HOSTS.get(platform) : undefined;
  return want !== undefined && secureHost(v) === want ? v : null;
}
export const textOf = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export const platformOf = (id) => (typeof id === 'string' ? PLATFORMS.get(id) ?? null : null);
export const partOf = (id) => (typeof id === 'string' ? PARTS.get(id) ?? null : null);

/** "8 Nov" in the given time zone (the browser's own when none is given); '' for anything that is not a date. */
export function dayText(iso, timeZone) {
  if (typeof iso !== 'string' || !iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'numeric', timeZone }).formatToParts(date);
    const day = Number(parts.find((p) => p.type === 'day')?.value ?? 0);
    const month = Number(parts.find((p) => p.type === 'month')?.value ?? 0);
    return `${day} ${MONTHS[month - 1] ?? ''}`.trim();
  } catch {
    return '';
  }
}

/** When a sign-in ends: { kind: 'ended' | 'soon' | 'until', day }, or null when there is no readable end date. */
export function expiryOf(iso, now = new Date(), timeZone) {
  const day = dayText(iso, timeZone);
  if (!day) return null;
  const end = new Date(iso);
  if (end < now) return Object.freeze({ kind: 'ended', day });
  return Object.freeze({ kind: end - now <= SOON_DAYS * DAY_MS ? 'soon' : 'until', day });
}

function statusOf(raw) {
  if (typeof raw !== 'string') return 'unknown';
  if (raw === 'connected') return 'connected';
  if (raw === 'disconnected') return 'off';
  return raw.trim() ? 'needs' : 'unknown';
}

/** One platform card from the app's answer for it; anything missing or damaged is "unknown". Only these fields are kept. */
function cardOf(id, acct, { now, timeZone }) {
  const known = isObject(acct);
  const status = known ? statusOf(acct.status) : 'unknown';
  const details = known && isObject(acct.details) ? acct.details : {};
  const type = id === 'instagram' && typeof details.accountType === 'string' && /^[A-Za-z ]{1,20}$/.test(details.accountType) ? details.accountType.toLowerCase() : '';
  return Object.freeze({
    id,
    status,
    name: known ? textOf(acct.account_name, MAX_NAME) || null : null,
    type,
    link: id === 'facebook' ? pageAddress(details.link) : null,
    expiry: known && status === 'connected' && id !== 'youtube' ? expiryOf(acct.token_expires_at, now, timeZone) : null,
    configured: known && (id === 'youtube' ? acct.clientConfigured === true : acct.appConfigured === true),
    signInPossible: !(id === 'instagram' && known && acct.signInPossible === false),
    trialIneligible: id === 'instagram' && details.trialReelIneligible === true,
    noLinkHelper: id === 'instagram' && status === 'connected' && acct.tunnelHelper === false, // picture posts and his own cover need it
    reelsWay: id === 'facebook' && known && REELS_WAYS.has(acct.reelsWay) ? acct.reelsWay : null,
  });
}

/** GET /api/accounts -> { youtube, instagram, facebook } cards, or null when the answer is not an object. */
export function readAccounts(answer, { now = new Date(), timeZone } = {}) {
  if (!isObject(answer)) return null;
  const ctx = { now, timeZone };
  return Object.freeze(Object.fromEntries(PLATFORM_IDS.map((id) => [id, cardOf(id, Object.hasOwn(answer, id) ? answer[id] : undefined, ctx)])));
}

/** The one line about the account: the state and the name, nothing else of the app's answer. */
export function lineOf(card) {
  const L = S.platforms.line;
  if (card.status === 'off') return L.off[card.id];
  if (card.status === 'needs') return L.needs[card.id];
  if (card.status === 'unknown') return L.unknown;
  if (!card.name) return L.connectedNoName;
  return fill(L.connected[card.id], { name: card.name, type: card.type ? ` (${card.type})` : '' });
}

const act = (id, label, allowed = true, reason = null) => Object.freeze({ id, label, allowed, reason: allowed ? null : reason });

/**
 * What a card offers, in order: [{ id, label, allowed, reason }]. A button that cannot work yet says why (the keys it needs are not saved).
 * A phone is offered nothing, and so is an account whose state is not known.
 */
export function actionsOf(card, { phone = false } = {}) {
  if (phone || !card || card.status === 'unknown') return [];
  const A = S.platforms.actions;
  const needs = S.platforms.needs[card.id];
  const connected = card.status === 'connected';
  const again = card.status === 'needs';
  if (card.id === 'youtube') return connected ? [act('disconnect', A.disconnect)] : [act('connect', again ? A.reconnect : A.connect, card.configured, needs)];
  if (card.id === 'instagram') {
    if (connected) return [act('disconnect', A.disconnect), ...(card.trialIneligible ? [act('resetTrial', A.resetTrial)] : [])];
    const signIn = act('connect', again ? A.reconnect : A.connectInstagram, card.configured, needs);
    const paste = act('token', A.pasteToken);
    return card.signInPossible ? [signIn, paste] : [paste, signIn]; // a sign-in that cannot work here is offered after the token
  }
  return connected ? [act('disconnect', A.disconnect), act('token', A.pasteNewToken)] : [act('token', A.pasteToken, card.configured, needs)];
}

const req = (method, path) => Object.freeze({ method, path });

/** The request of an action, or null when the action or the platform is not on the lists: nothing odd is ever sent. */
export function requestFor(action, platform) {
  switch (action) {
    case 'connect': return SIGN_IN.has(platform) ? req('POST', `/api/accounts/${platform}/connect`) : null;
    case 'disconnect': return PLATFORMS.has(platform) ? req('POST', `/api/accounts/${platform}/disconnect`) : null;
    case 'resetTrial': return req('POST', '/api/accounts/instagram/reset-trial-ineligible');
    case 'token': return TOKEN.has(platform) ? req('POST', `/api/accounts/${platform}/token`) : null;
    default: return null;
  }
}

/** The body of a token request: Instagram sends the token, Facebook the token and the chosen Page (or null). Used once, never kept. */
export function tokenBodyOf(platform, token, pageId = null) {
  if (platform === 'instagram') return { token };
  return platform === 'facebook' ? { token, pageId } : null;
}

/** { ok: true, value } with the pasted text trimmed, or { ok: false, kind } (a key of S.errors): the reason never repeats the text. */
export function tokenCheck(text) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) return { ok: false, kind: 'tokenEmpty' };
  if (/[\r\n]/.test(value)) return { ok: false, kind: 'tokenOneLine' };
  if (value.length > MAX_TOKEN) return { ok: false, kind: 'tokenTooLong' };
  return { ok: true, value };
}

/** The Pages of a "choose a Page" answer, as { id, name, canPost } (names only, at most MAX_PAGES), or null when it is not one. */
export function choosePagesOf(err) {
  if (err?.code !== 'choose_page' || !Array.isArray(err.details?.pages)) return null;
  const pages = err.details.pages
    .filter((p) => isObject(p) && (typeof p.id === 'string' || typeof p.id === 'number') && /^\d{1,30}$/.test(String(p.id)))
    .slice(0, MAX_PAGES)
    .map((p) => Object.freeze({ id: String(p.id), name: textOf(p.name, MAX_PAGE_NAME), canPost: p.canPost === true }));
  return pages.length ? Object.freeze(pages) : null;
}

/** The Page to send: only one the app listed. Before any list exists no Page is named. */
export function pageChoice(value, pages) {
  if (pages === null || pages === undefined) return { ok: true, pageId: null };
  return typeof value === 'string' && pages.some((p) => p.id === value) ? { ok: true, pageId: value } : { ok: false, kind: 'pageNotChosen' };
}
