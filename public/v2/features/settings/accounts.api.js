// R4-V2 P7-S1: Accounts data. Reads go through the shared query (one request for the same key, dropped when the route changes);
// every change is a call from a button and refreshes what it changed. A token typed into a field is sent once, in the body of one call,
// and is not kept, logged or returned. Real endpoints: public/js/views/publishing.js and phone-setup.js (v1) and src/web/api-growth.js / api-phone.js.
import { query, invalidate } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { loadSettings } from './settings-a.api.js';

const TTL_MS = 5_000;
const KEY = Object.freeze({ accounts: 'settings:accounts', phone: 'settings:phone' });

/** The sign-in page address the server returned: only https may be opened in a new tab. */
export const safeAuthUrl = (url) => (/^https:\/\/[^\s"'<>]+$/i.test(String(url ?? '')) ? String(url) : null);

/** Soft: a failure of an extra gives null, a route change is passed on. */
async function soft(promise) {
  try { return await promise; } catch (err) { if (err?.name === 'AbortError') throw err; return null; }
}

/** The accounts panel's data. phone is null when it cannot be read (a phone, or Tailscale missing). */
export async function loadAccounts(deps = {}) {
  const ask = deps.ask ?? query;
  const call = deps.call ?? lazyApi;
  const [accounts, answer, phone] = await Promise.all([
    ask(KEY.accounts, () => call('GET', '/api/accounts'), { ttl: TTL_MS }),
    loadSettings(deps),
    soft(ask(KEY.phone, () => call('GET', '/api/phone'), { ttl: TTL_MS })),
  ]);
  return { accounts, settings: answer.settings, phone };
}

export const loadPhone = (deps = {}) => (deps.ask ?? query)(KEY.phone, () => (deps.call ?? lazyApi)('GET', '/api/phone'), { ttl: 0 });

const refresh = () => { invalidate(KEY.accounts); invalidate(KEY.phone); };

/** Starts a sign-in. Resolves to the address to open (https only), or throws a sentence. */
export async function startConnect(platform, deps = {}) {
  const { authUrl } = await (deps.call ?? lazyApi)('POST', `/api/accounts/${encodeURIComponent(platform)}/connect`);
  const url = safeAuthUrl(authUrl);
  if (!url) throw new Error('The sign-in address was not safe to open.');
  return url;
}

export async function disconnect(platform, deps = {}) {
  await (deps.call ?? lazyApi)('POST', `/api/accounts/${encodeURIComponent(platform)}/disconnect`);
  refresh();
}

export async function resetTrial(deps = {}) {
  await (deps.call ?? lazyApi)('POST', '/api/accounts/instagram/reset-trial-ineligible');
  refresh();
}

/**
 * Sends a pasted token. Facebook with several Pages answers choose_page: this resolves { choose: [{ id, name, canPost }] } and the person picks
 * one and sends again. Resolves { connected: true } otherwise. The token is not stored here.
 */
export async function sendToken(platform, { token, pageId = null }, deps = {}) {
  const call = deps.call ?? lazyApi;
  try {
    await call('POST', `/api/accounts/${encodeURIComponent(platform)}/token`, platform === 'facebook' ? { token, pageId } : { token });
  } catch (err) {
    if (err?.code !== 'choose_page') throw err;
    return { choose: (err.details?.pages ?? []).map((p) => ({ id: String(p.id), name: String(p.name), canPost: Boolean(p.canPost) })) };
  }
  refresh();
  return { connected: true };
}

export async function setPhoneAccess(on, deps = {}) {
  await (deps.call ?? lazyApi)('POST', '/api/phone/serve', { on: Boolean(on) });
  refresh();
}

/** { url, code, expiresAt } for one pairing. The code works once and ends in minutes. */
export const startPairing = (deps = {}) => (deps.call ?? lazyApi)('POST', '/api/phone/pairing');

export async function removeDevice(id, deps = {}) {
  await (deps.call ?? lazyApi)('DELETE', `/api/phone/devices/${encodeURIComponent(id)}`);
  refresh();
}

// ---------- phone review with Telegram (GET /api/telegram, POST /api/telegram/pair|test|unpair; laptop only) ----------
/** { tokenConfigured, paired, chatHint, botUsername, polling, pairing: { code }, lastError } or { error } when Telegram cannot be reached. */
export const loadTelegram = async (deps = {}) => {
  try { return await (deps.ask ?? query)('settings:telegram', () => (deps.call ?? lazyApi)('GET', '/api/telegram'), { ttl: 0 }); } catch (err) {
    if (err?.name === 'AbortError' || err?.code === 'laptop_only') throw err;
    return { error: err.message };
  }
};

export async function telegramAction(name, deps = {}) {
  if (!['pair', 'test', 'unpair'].includes(name)) throw new TypeError('telegramAction: unknown action');
  await (deps.call ?? lazyApi)('POST', `/api/telegram/${name}`);
  invalidate('settings:telegram');
}
