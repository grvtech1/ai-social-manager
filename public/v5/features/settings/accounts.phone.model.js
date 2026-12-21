// App v5 (UI3 Settings slice C1): phone access (Tailscale, pairing, paired phones) and Telegram, the pure side. Both are laptop only: the app refuses
// every /api/phone and /api/telegram request that comes from a phone (src/web/phone.js PHONE_BLOCKED), so a phone never asks.
// What is kept of the app's answers: steps are real booleans (a damaged answer is "not known", never "set up"); a paired phone is its id, name and two
// days (the person's login and the key hash that the app lists are never copied); the app's own error text of Telegram becomes a plain yes or no.
// Pure: no DOM, no network, no timers.
import { accounts as S } from '../../strings/en.accounts.js';
import { fill, isObject, textOf, secureAddress, dayText } from './accounts.model.js';

const DEVICE_ID = /^ph_[0-9a-f]{12}$/;
const MAX_DEVICES = 20;
const MAX_DEVICE_NAME = 80;
const TELEGRAM_ACTIONS = new Set(['pair', 'test', 'unpair']);
const req = (method, path, body) => Object.freeze({ method, path, ...(body === undefined ? {} : { body: Object.freeze(body) }) });

/** GET /api/phone -> { serving, enabled, url, tailscale: { installed, running, httpsReady }, devices: [{ id, name, created, seen }], pairingEndsAt } or null. */
export function readPhone(answer, { timeZone } = {}) {
  const ts = answer?.tailscale;
  if (!isObject(answer) || !isObject(ts) || typeof answer.serving !== 'boolean' || !Array.isArray(answer.devices)) return null;
  if (![ts.installed, ts.running, ts.httpsReady].every((v) => typeof v === 'boolean')) return null;
  const devices = answer.devices
    .filter((d) => isObject(d) && typeof d.id === 'string' && DEVICE_ID.test(d.id))
    .slice(0, MAX_DEVICES)
    .map((d) => Object.freeze({ id: d.id, name: textOf(d.name, MAX_DEVICE_NAME), created: dayText(d.createdAt, timeZone), seen: dayText(d.lastSeenAt, timeZone) }));
  return Object.freeze({
    serving: answer.serving,
    enabled: answer.enabled === true,
    url: secureAddress(answer.url),
    tailscale: Object.freeze({ installed: ts.installed, running: ts.running, httpsReady: ts.httpsReady }),
    devices: Object.freeze(devices),
    pairingEndsAt: isObject(answer.pairing) && Number.isFinite(Date.parse(answer.pairing.expiresAt)) ? answer.pairing.expiresAt : null,
  });
}

/** The paired phone with this id, or null (an id that is not on the list is never looked up as a property). */
export const deviceOf = (phone, id) => (typeof id === 'string' && DEVICE_ID.test(id) ? phone?.devices?.find((d) => d.id === id) ?? null : null);

/** The Tailscale steps, each done or to do. */
export function phoneSteps(phone) {
  const P = S.phone.steps;
  const ts = phone.tailscale;
  return Object.freeze([
    { id: 'install', label: P.install, done: ts.installed },
    { id: 'running', label: P.running, done: ts.running },
    { id: 'https', label: P.https, done: ts.httpsReady },
    { id: 'serving', label: phone.url ? fill(P.servingAt, { url: phone.url }) : P.serving, done: phone.serving },
  ].map((s) => Object.freeze(s)));
}

/** POST /api/phone/pairing -> { code, expiresAt, url } for one pairing, or null when the answer cannot be used. */
export function readPairing(answer) {
  if (!isObject(answer) || typeof answer.code !== 'string' || !/^[A-Za-z0-9-]{4,24}$/.test(answer.code)) return null;
  const url = secureAddress(answer.url);
  if (!url || typeof answer.expiresAt !== 'string' || !Number.isFinite(Date.parse(answer.expiresAt))) return null;
  return Object.freeze({ code: answer.code, expiresAt: answer.expiresAt, url });
}

/** The time a pairing code ends, as "10:05" (in the given time zone, else the browser's own); '' for an odd value. */
export function pairingEnds(expiresAt, timeZone) {
  const end = new Date(typeof expiresAt === 'string' ? expiresAt : NaN);
  if (Number.isNaN(end.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(end);
  } catch {
    return '';
  }
}

/** GET /api/telegram -> { tokenConfigured, paired, chatHint, botUsername, polling, pairingCode, problem } or null. */
export function readTelegram(answer) {
  if (!isObject(answer) || ![answer.tokenConfigured, answer.paired, answer.polling].every((v) => typeof v === 'boolean')) return null;
  const code = isObject(answer.pairing) && typeof answer.pairing.code === 'string' && /^\d{4,10}$/.test(answer.pairing.code) ? answer.pairing.code : null;
  return Object.freeze({
    tokenConfigured: answer.tokenConfigured,
    paired: answer.paired,
    chatHint: typeof answer.chatHint === 'string' && /^[…\d-]{1,8}$/.test(answer.chatHint) ? answer.chatHint : '',
    botUsername: typeof answer.botUsername === 'string' && /^[A-Za-z0-9_]{3,64}$/.test(answer.botUsername) ? answer.botUsername : '',
    polling: answer.polling,
    pairingCode: code,
    problem: Boolean(answer.lastError),
  });
}

/** The request of a phone action ('serve' with true or false, 'pairing', 'remove' with a paired phone's id), or null: nothing odd is ever sent. */
export function phoneRequest(kind, arg) {
  switch (kind) {
    case 'serve': return typeof arg === 'boolean' ? req('POST', '/api/phone/serve', { on: arg }) : null;
    case 'pairing': return req('POST', '/api/phone/pairing');
    case 'remove': return typeof arg === 'string' && DEVICE_ID.test(arg) ? req('DELETE', `/api/phone/devices/${arg}`) : null;
    default: return null;
  }
}

/** The request of a Telegram action (pair, test or unpair), or null. */
export const telegramRequest = (name) => (typeof name === 'string' && TELEGRAM_ACTIONS.has(name) ? req('POST', `/api/telegram/${name}`) : null);
