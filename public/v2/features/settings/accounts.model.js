// R4-V2 P7-S1: Accounts, pure. What each connected account card says and offers, the "Get set up" list, the phone steps and the
// pairing countdown. No DOM, no network: the view (accounts.view.js) draws what this returns. Every word comes from strings/en.js (settingsA).
// Secrets never pass through here: an account row from the server carries names and dates, and nothing else is copied.
import { STRINGS } from '../../strings/en.js';
import { plainError } from '../../../js/plain-errors.js';

const T = STRINGS.settingsA;
const SOON_DAYS = 3;
const DAY_MS = 86_400_000;
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const safeHttps = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u ?? '')) ? String(u) : null);

export const PLATFORMS = Object.freeze(['youtube', 'instagram', 'facebook']);

/** True when the server refused because this is a phone (src/web/http.js: code laptop_only). */
export const isLaptopOnly = (err) => err?.code === 'laptop_only';

/** "8 Nov" in the given time zone (the browser's own when none is given). */
export function dayText(iso, timeZone) {
  if (!iso) return ''; // new Date(null) is 1 Jan 1970: an empty date stays empty
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'numeric', timeZone }).formatToParts(d);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? 0); // the number, so "8 Nov" and not "08 Nov"
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? 0);
  return `${day} ${MONTHS[month - 1] ?? ''}`.trim();
}

/** When a sign-in ends, in words. null when the account has no end date (a Facebook Page token does not expire). */
export function expiryText(iso, now = new Date(), timeZone) {
  if (!iso) return null;
  const end = new Date(iso);
  if (Number.isNaN(end.getTime())) return null;
  const day = dayText(iso, timeZone);
  if (end < now) return { text: fill(T.accounts.expiry.ended, { day }), soon: false, expired: true };
  const soon = end - now <= SOON_DAYS * DAY_MS;
  return { text: fill(soon ? T.accounts.expiry.soon : T.accounts.expiry.until, { day }), soon, expired: false };
}

const statusOf = (acct) => {
  if (acct?.status === 'connected') return 'connected';
  return !acct?.status || acct.status === 'disconnected' ? 'off' : 'needs';
};

function errorOf(acct, platform, status) {
  const raw = acct?.last_error;
  if (!raw || (platform === 'facebook' && status === 'connected')) return null;
  const plain = plainError(String(raw));
  return { what: plain?.what ?? T.accounts.errorGeneric, tryThis: plain?.tryThis ?? null, technical: String(raw) };
}

function needsOf(platform, acct) {
  const N = T.accounts.needs;
  if (platform === 'youtube') return [{ id: 'client', ok: Boolean(acct?.clientConfigured), text: N.youtubeKeysItem }];
  if (platform === 'instagram') {
    return [{ id: 'app', ok: Boolean(acct?.appConfigured), text: N.instagramKeysItem }, { id: 'tunnel', ok: Boolean(acct?.tunnelHelper), text: N.instagramTunnelItem }];
  }
  return [{ id: 'app', ok: Boolean(acct?.appConfigured), text: N.facebookKeysItem }];
}

const act = (action, label, variant = 'secondary', disabledReason = null) => ({ action, label, variant, ...(disabledReason ? { disabledReason } : {}) });

function actionsOf(platform, acct, status) {
  const A = T.accounts.actions;
  const N = T.accounts.needs;
  const connected = status === 'connected';
  if (platform === 'youtube') {
    return connected ? [act('disconnect', A.disconnectRevoke)] : [act('connect', status === 'needs' ? A.reconnect : A.connect, 'neo', acct?.clientConfigured ? null : N.youtubeKeys)];
  }
  if (platform === 'instagram') {
    if (connected) return [act('disconnect', A.disconnect), ...(acct?.details?.trialReelIneligible ? [act('resetTrial', A.resetTrial)] : [])];
    // signInPossible=false means the redirect URI is http://localhost, which Meta rejects.
    // In that case paste-token is the only working route: promote it to primary.
    const signInOk = acct?.signInPossible !== false; // undefined or true → keep existing connect-first order
    if (signInOk) {
      return [act('connect', status === 'needs' ? A.reconnect : A.connectInstagram, 'neo', acct?.appConfigured ? null : N.instagramKeys), act('token', A.pasteToken)];
    }
    return [act('token', A.pasteToken, 'neo'), act('connect', status === 'needs' ? A.reconnect : A.connectInstagram, 'secondary', acct?.appConfigured ? null : N.instagramKeys)];
  }
  return connected ? [act('disconnect', A.disconnect), act('token', A.pasteNewToken)] : [act('token', A.pasteToken, 'neo', acct?.appConfigured ? null : N.facebookKeys)];
}

function lineOf(platform, acct, status) {
  const L = T.accounts.line;
  if (status === 'off') return L.off[platform];
  const name = acct?.account_name;
  if (status === 'needs') return L.needs[platform];
  if (!name) return L.connectedNoName;
  return fill(L.connected[platform], { name, type: acct?.details?.accountType ? ` (${String(acct.details.accountType).toLowerCase()})` : '' });
}

/**
 * The card for one platform. `readOnly` (a phone) keeps every action but makes each one unavailable with the laptop reason.
 * Returns { platform, name, status: 'connected'|'off'|'needs', statusWord, line, link, expiry, error, needs, actions, signInNote }.
 */
export function accountCard(platform, acct, { now = new Date(), readOnly = false, timeZone } = {}) {
  const status = statusOf(acct);
  const actions = actionsOf(platform, acct, status).map((a) => (readOnly ? { ...a, disabledReason: T.readOnly.short } : a));
  // signInNote: shown when Instagram cannot use OAuth because the redirect URI is http.
  const signInNote = platform === 'instagram' && acct?.signInPossible === false && status !== 'connected'
    ? T.accounts.instagramHttpNote
    : null;
  return Object.freeze({
    platform,
    name: T.accounts.names[platform],
    status,
    statusWord: T.accounts.status[status],
    line: lineOf(platform, acct, status),
    link: platform === 'facebook' ? safeHttps(acct?.details?.link) : null,
    // YouTube's token_expires_at is the one-hour access pass the app renews by itself (not the end of his sign-in): no line.
    // A renewal that fails shows as an error. Instagram's is the real 60-day sign-in end, so it stays.
    expiry: status === 'connected' && platform !== 'youtube' ? expiryText(acct?.token_expires_at, now, timeZone) : null,
    error: errorOf(acct, platform, status),
    needs: needsOf(platform, acct),
    signInNote,
    actions,
  });
}

const connected = (accounts, p) => accounts?.[p]?.status === 'connected';

/**
 * The "Get set up" list: six real facts, each done or not, and the first one still to do. `phone` is GET /api/phone, or null when not known
 * (then the phone step stays "to do": nothing is marked done by guess). The phone step is optional (the app works without it).
 */
export function setupChecklist({ settings, accounts, phone }) {
  const S = T.accounts.setup.steps;
  const handles = settings?.brand?.handles ?? {};
  const steps = [
    { id: 'brand', label: S.brand, done: Boolean(settings?.brand?.name && (handles.instagram || handles.youtube)), href: '#/settings/brand', cta: T.accounts.setup.edit },
    { id: 'youtube', label: S.youtube, done: connected(accounts, 'youtube'), target: 'youtube', cta: T.accounts.setup.connect },
    { id: 'instagram', label: S.instagram, done: connected(accounts, 'instagram'), target: 'instagram', cta: T.accounts.setup.connect },
    { id: 'facebook', label: S.facebook, done: connected(accounts, 'facebook'), target: 'facebook', cta: T.accounts.setup.connect },
    { id: 'voice', label: S.voice, done: Boolean(settings?.production?.voice?.provider), href: '#/settings/voice', cta: T.accounts.setup.choose },
    { id: 'phone', label: S.phone, done: Boolean(phone?.serving && phone?.devices?.length > 0), href: '#/settings/accounts?tab=phone', cta: T.accounts.setup.setUp, optional: true },
  ].map((s) => Object.freeze(s));
  const done = steps.filter((s) => s.done).length;
  const requiredDone = steps.filter((s) => !s.optional).every((s) => s.done);
  return Object.freeze({ steps, done, total: steps.length, next: steps.find((s) => !s.done) ?? null, requiredDone });
}

/** The Tailscale steps, each done or to do (GET /api/phone). null when unknown: all to do. */
export function phoneSteps(status) {
  const ts = status?.tailscale ?? {};
  const P = T.phone.steps;
  return [
    { id: 'install', label: P.install, done: Boolean(ts.installed) },
    { id: 'running', label: P.running, done: Boolean(ts.running) },
    { id: 'https', label: P.https, done: Boolean(ts.httpsReady) },
    { id: 'serving', label: status?.url ? fill(P.servingAt, { url: status.url }) : P.serving, done: Boolean(status?.serving) },
  ];
}

/** "Works once, for 4:30 more." or the expired words. */
export function pairingLeft(expiresAt, now = new Date()) {
  const end = Date.parse(expiresAt);
  const seconds = Number.isFinite(end) ? Math.max(0, Math.round((end - now.getTime()) / 1000)) : 0;
  if (!seconds) return T.phone.codeExpired;
  return fill(T.phone.codeLeft, { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` });
}

/** Paired phones: a name and two dates. A key or token the server might add is never copied. */
export function deviceRows(devices, timeZone) {
  return (Array.isArray(devices) ? devices : []).map((d) => ({ id: String(d.id), name: String(d.name ?? ''), created: dayText(d.createdAt, timeZone), lastSeen: dayText(d.lastSeenAt, timeZone) || T.phone.neverUsed }));
}
