// App v5 (UI3 Settings slice C1): what the Accounts group does, with no DOM in it (so the rules run under node --test).
//   - It reads the four parts (GET /api/accounts, the Facebook switch, phone access, Telegram) and shows only what the app said; a damaged answer is
//     "not known" for that part, never "connected" or "on". After EVERY change it reads the part again: the value pressed is never trusted.
//   - A disconnect, turning Facebook off, removing a phone and unpairing Telegram first open a confirm (the page starts focus on Cancel); nothing is sent until it is confirmed.
//   - One request at a time across the whole group: a second press while one runs does nothing (a double click sends one request).
//   - A phone sends nothing and reads nothing of phone access or Telegram (the app refuses both): every control says "Do this on the laptop".
//   - A pasted token travels once, in the body of one request. It is in no state, no message and no error; the page empties its field before it calls us.
//   - No timers: nothing refreshes, retries or makes a pairing code by itself. "Try again" and "Refresh" only read.
// Every message comes from a code or from the state read back; the app's own words are never shown.
import { accounts as S } from '../../strings/en.accounts.js';
import {
  platformOf, readAccounts, actionsOf, requestFor, tokenCheck, tokenBodyOf, pageChoice, choosePagesOf, errorKind, fill, signInAddress,
} from './accounts.model.js';
import { FB_PATHS, readFbSwitch, fbRequest, readPreflight, preflightLines, readEligibility, eligibilityText } from './accounts.fb.model.js';
import { readPhone, readPairing, readTelegram, phoneRequest, telegramRequest, deviceOf } from './accounts.phone.model.js';
import { READ_PATHS, read, send } from './accounts.api.js';

const RETRY = new Set(['offline', 'other', 'unread']);
const say = (kind, scope = 'group', tone = 'error', text = S.errors[kind]) => Object.freeze({ tone, kind, scope, text, retry: tone === 'error' && RETRY.has(kind), reload: tone === 'error' && kind === 'stale' });
const part = (status = 'idle', data = null, kind = null) => Object.freeze({ status, data, kind });

/** The four reads: which reader understands the answer, and whether the app refuses a phone this read. */
const SECTIONS = Object.freeze({
  accounts: { read: (a, ctx) => readAccounts(a, ctx), laptop: false },
  fb: { read: (a) => readFbSwitch(a), laptop: false },
  phone: { read: (a, ctx) => readPhone(a, ctx), laptop: true },
  telegram: { read: (a) => readTelegram(a), laptop: true },
});
const NAMES = Object.freeze(Object.keys(SECTIONS));

/**
 * createAccountsController({ request, phone, onPhone, blocked, now, timeZone }): request(method, path, body) is the Settings screen's request function; phone()
 * says whether this page is limited to a phone's rights; onPhone() is called when the app says "laptop only" (the page then limits itself too);
 * blocked() says another part of the page (the keys) has a request running, so this one waits.
 * Returns { state, subscribe, load, connect, askDisconnect, openToken, closeToken, submitToken, resetTrial, fbToggle, checkFb, serve, pair, hideCode,
 * askRemove, tgPair, tgTest, askUnpair, confirm, cancel, canSubmitToken, destroy }.
 */
export function createAccountsController({ request, phone = () => false, onPhone = () => {}, blocked = () => false, now = () => new Date(), timeZone }) {
  let state = Object.freeze({ accounts: part(), fb: part(), phone: part(), telegram: part(), eligibility: null, pairing: null, token: null, confirm: null, busy: null, message: null });
  let alive = true;
  const reads = Object.fromEntries(NAMES.map((n) => [n, 0])); // the newest read of a part wins: an older, slower answer is dropped
  const listeners = new Set();

  const set = (patch) => {
    if (!alive) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn(state);
  };
  const ready = () => alive && !state.busy && !blocked(); // blocked(): another part of the page (the keys) has a request running
  const refuseOnPhone = (scope = 'group') => {
    if (!phone()) return false;
    set({ confirm: null, message: say('laptop', scope) });
    return true;
  };
  const tellPhone = (kind) => { if (kind === 'laptop' && alive) onPhone(); }; // a late answer never reaches a page that was left

  /** What a read leaves behind: a pairing code that the app no longer lists (used, ended, or replaced) is hidden. */
  function afterRead(name, data) {
    if (name !== 'phone' || !state.pairing || !data || data.pairingEndsAt === state.pairing.expiresAt) return {};
    return { pairing: null, message: say('codeGone', 'phone', 'info', S.phone.codeGone) };
  }

  /** One read of a part. It returns what ITS OWN answer was (a `part`), also when a newer read has taken over and this answer is dropped. */
  async function readPart(name) {
    reads[name] += 1;
    const mine = reads[name];
    const current = () => alive && mine === reads[name];
    let own;
    try {
      const data = SECTIONS[name].read(await read(request, READ_PATHS[name]), { now: now(), timeZone });
      own = data ? part('ready', data) : part('failed', null, 'other');
      if (current()) set({ [name]: own, ...afterRead(name, data) });
    } catch (err) {
      const kind = errorKind(err);
      own = part('failed', null, kind);
      if (current()) {
        if (SECTIONS[name].laptop) tellPhone(kind);
        set({ [name]: own });
      }
    }
    return own;
  }

  async function load() {
    if (!alive) return;
    const names = phone() ? NAMES.filter((n) => !SECTIONS[n].laptop) : NAMES;
    const patch = Object.fromEntries(NAMES.map((n) => [n, names.includes(n) ? (state[n].data ? state[n] : part('loading')) : part('skipped')]));
    set({ ...patch, message: null });
    await Promise.all(names.map(readPart));
  }

  /**
   * One change: send it, read the parts it touched again, and say what THE STATE THAT READ SHOWED (not the state from before the write, and not the
   * state a newer read of the same part may have left meanwhile). `done` / `miss` are [kind, text] for "it shows what was asked" and "it does not";
   * `fail` is the [kind, text] an error of the app (not laptop, stale, offline) is told as.
   */
  async function perform({ busy, scope, req, body, reread, check, done, miss, fail = null, onAnswer = null }) {
    if (!req) return;
    set({ busy, confirm: null, message: null });
    let failure = null;
    let answer = null;
    try {
      answer = await send(request, req, body);
    } catch (err) {
      failure = errorKind(err);
      tellPhone(failure);
    }
    if (!alive) return;
    if (!failure) onAnswer?.(answer);
    const own = await Promise.all(reread.map(readPart)); // never trust the pressed value: ask the app what is true now
    if (!alive) return;
    const readBack = { ...state, ...Object.fromEntries(reread.map((n, i) => [n, own[i]])) }; // the state as the change's own re-read returned it
    const unread = own.some((p) => p.status !== 'ready');
    let message;
    if (failure) message = failure === 'other' && fail ? say(fail[0], scope, 'error', fail[1]) : say(failure, scope);
    else if (unread) message = say('unread', scope);
    else if (check(readBack)) message = say(done[0], scope, 'ok', done[1]);
    else message = say(miss[0], scope, miss[2] ?? 'info', miss[1]);
    set({ busy: null, message });
  }

  const cardOf = (id) => (id ? state.accounts.data?.[id] ?? null : null);

  // ---------- platforms ----------
  async function connect(platform, tab = null) {
    const close = () => tab?.close?.();
    const id = platformOf(platform);
    const req = id ? requestFor('connect', id) : null;
    const card = cardOf(id);
    const scope = `platform:${id}`;
    if (!ready() || !req || !card || card.status === 'connected' || card.status === 'unknown') { close(); return; }
    if (phone()) { close(); set({ message: say('laptop', scope) }); return; }
    if (!card.configured) { close(); set({ message: say('needKeys', scope, 'error', S.platforms.needs[id]) }); return; }
    if (!tab) { set({ message: say('blocked', scope) }); return; }
    set({ busy: `connect:${id}`, message: null, confirm: null });
    let failure = null;
    let url = null;
    try {
      url = signInAddress(id, (await send(request, req))?.authUrl); // only the host the app builds for this platform
      if (!url) failure = 'unsafeLink';
    } catch (err) {
      failure = errorKind(err);
      tellPhone(failure);
    }
    if (!alive) { close(); return; }
    if (failure) close(); else tab.go(url); // the sign-in address goes straight to the tab: it is not kept
    url = null;
    await readPart('accounts');
    if (alive) set({ busy: null, message: failure ? say(failure, scope) : say('signInOpened', scope, 'info', S.said.signInOpened) });
  }

  function askDisconnect(platform) {
    const id = platformOf(platform);
    if (!ready() || !id || refuseOnPhone(`platform:${id}`)) return;
    if (cardOf(id)?.status !== 'connected') return;
    set({ confirm: Object.freeze({ kind: 'disconnect', platform: id }), message: null });
  }

  const disconnect = (id) => perform({
    busy: `disconnect:${id}`, scope: `platform:${id}`, req: requestFor('disconnect', id), reread: ['accounts'],
    check: (s) => s.accounts.data?.[id]?.status !== 'connected',
    done: ['disconnected', fill(S.said.disconnected, { name: S.platforms.names[id] })], miss: ['notDisconnected', S.said.notDisconnected],
  });

  function openToken(platform) {
    const id = platformOf(platform);
    const card = cardOf(id);
    if (!ready() || !id || !requestFor('token', id) || refuseOnPhone(`platform:${id}`)) return;
    const token = card ? actionsOf(card).find((a) => a.id === 'token') : null;
    if (!token) return;
    if (!token.allowed) { set({ message: say('needKeys', `platform:${id}`, 'error', S.platforms.needs[id]) }); return; }
    set({ token: Object.freeze({ platform: id, pages: null }), confirm: null, message: null });
  }

  function closeToken() {
    if (alive && state.token && !state.busy) set({ token: null, message: null });
  }

  /** The page may take the pasted text out of its field: is a token being sent right now, or is none open? */
  const canSubmitToken = () => ready() && Boolean(state.token) && !phone();

  /**
   * The pasted token and the Page the person picked. The text is checked, sent once and dropped: the page has already emptied its field.
   * Facebook with several Pages answers with their names; then the person picks one and pastes the token again (nothing is kept meanwhile).
   */
  async function submitToken(raw, pageId = null) {
    const form = state.token;
    if (!ready() || !form) return;
    const scope = `token:${form.platform}`;
    if (refuseOnPhone(scope)) return;
    let checked = tokenCheck(raw);
    const choice = checked.ok ? pageChoice(pageId, form.pages) : null;
    if (!checked.ok || !choice.ok) { set({ message: say(checked.ok ? choice.kind : checked.kind, scope) }); return; }
    let body = tokenBodyOf(form.platform, checked.value, choice.pageId);
    checked = null; // the text is only in the body from here on
    raw = null;
    set({ busy: `token:${form.platform}`, message: null });
    let failure = null;
    let pages = null;
    try {
      await send(request, requestFor('token', form.platform), body);
    } catch (err) {
      pages = choosePagesOf(err);
      failure = pages ? 'choosePage' : errorKind(err);
      tellPhone(failure);
    } finally {
      if (body) body.token = null; // the text is wiped from the body, whoever else still holds that object
      body = null; // the token is gone with the request
    }
    if (!alive) return;
    const own = await readPart('accounts'); // what THIS re-read returned, whatever a newer read left meanwhile
    if (!alive) return;
    const platform = form.platform;
    const card = own.data?.[platform] ?? null;
    if (pages) { set({ busy: null, token: Object.freeze({ platform, pages }), message: say('choosePage', scope, 'info', S.platforms.token.choosePage) }); return; }
    if (failure) { set({ busy: null, message: failure === 'other' ? say('tokenRejected', scope) : say(failure, scope) }); return; }
    if (own.status !== 'ready') { set({ busy: null, token: null, message: say('unread', `platform:${platform}`) }); return; }
    const message = card?.status === 'connected' ? say('connected', `platform:${platform}`, 'ok', fill(S.said.connected, { name: S.platforms.names[platform] })) : say('notShown', `platform:${platform}`, 'info', S.said.notShown);
    set({ busy: null, token: null, message });
  }

  function resetTrial() {
    const card = cardOf('instagram');
    if (!ready() || refuseOnPhone('platform:instagram') || card?.status !== 'connected' || !card.trialIneligible) return undefined;
    return perform({
      busy: 'resetTrial', scope: 'platform:instagram', req: requestFor('resetTrial'), reread: ['accounts'],
      check: (s) => s.accounts.data?.instagram?.trialIneligible === false, done: ['trialReset', S.said.trialReset], miss: ['changedElsewhere', S.said.changedElsewhere],
    });
  }

  // ---------- the Facebook switch ----------
  /** On -> it reads what would not go out and asks first; off -> it turns on at once. Either way the switch is read again. */
  async function fbToggle() {
    const fb = state.fb.data;
    if (!ready() || refuseOnPhone('fb') || !fb) return;
    if (!fb.on) {
      await perform({ busy: 'fb', scope: 'fb', req: fbRequest(true), reread: ['fb'], check: (s) => s.fb.data?.on === true, done: ['fbOn', S.fb.saidOn], miss: ['fbDiffers', S.fb.differs] });
      return;
    }
    set({ busy: 'fb-ask', message: null, confirm: null });
    let pre = null;
    let failure = null;
    try {
      pre = readPreflight(await read(request, FB_PATHS.preflight));
    } catch (err) {
      failure = errorKind(err);
      tellPhone(failure);
    }
    if (!alive) return;
    if (pre) { set({ busy: null, confirm: Object.freeze({ kind: 'fb-off', lines: preflightLines(pre) }) }); return; }
    set({ busy: null, message: failure === 'laptop' || failure === 'stale' ? say(failure, 'fb') : say('preflightFailed', 'fb', 'error', S.fb.preflightFailed) });
  }

  const fbOff = () => perform({ busy: 'fb', scope: 'fb', req: fbRequest(false), reread: ['fb'], check: (s) => s.fb.data?.on === false, done: ['fbOff', S.fb.saidOff], miss: ['fbDiffers', S.fb.differs] });

  /** Reads the saved views and answers "is Facebook worth turning on". It never turns anything on. */
  async function checkFb() {
    if (!ready() || refuseOnPhone('fb')) return;
    set({ busy: 'fb-check', message: null, confirm: null });
    let text = null;
    let failure = null;
    try {
      const e = readEligibility(await read(request, FB_PATHS.eligibility));
      text = e ? eligibilityText(e) : null;
      if (!e) failure = 'other';
    } catch (err) {
      failure = errorKind(err);
      tellPhone(failure);
    }
    if (alive) set({ busy: null, eligibility: text, message: failure ? say(failure, 'fb') : null });
  }

  // ---------- phone access ----------
  function serve(on) {
    const p = state.phone.data;
    const req = typeof on === 'boolean' ? phoneRequest('serve', on) : null;
    if (!ready() || !req || refuseOnPhone('phone') || !p) return undefined;
    if (on && !(p.tailscale.running && p.tailscale.httpsReady)) { set({ message: say('needTailscale', 'phone', 'error', S.phone.needTailscale) }); return undefined; }
    return perform({
      busy: 'serve', scope: 'phone', req, reread: ['phone'], check: (s) => s.phone.data?.serving === on,
      done: on ? ['serveOn', S.phone.saidOn] : ['serveOff', S.phone.saidOff], miss: ['notAsked', S.phone.notAsked],
    });
  }

  /** One pairing code per press. The code is shown from the answer to this press only, and goes when the app no longer lists it. */
  function pair() {
    const p = state.phone.data;
    if (!ready() || refuseOnPhone('phone') || !p) return undefined;
    if (!p.serving) { set({ message: say('needHost', 'phone', 'error', S.phone.needHost) }); return undefined; }
    let made = null;
    return perform({
      busy: 'pairing', scope: 'phone', req: phoneRequest('pairing'), reread: ['phone'],
      onAnswer: (answer) => { made = readPairing(answer); set({ pairing: made }); },
      check: () => made !== null, done: ['codeMade', S.phone.saidCode], miss: ['badPairing', S.phone.badAnswer, 'error'],
    });
  }

  const hideCode = () => { if (alive && state.pairing) set({ pairing: null }); };

  function askRemove(id) {
    const device = deviceOf(state.phone.data, id);
    if (!ready() || !device || refuseOnPhone('devices')) return;
    set({ confirm: Object.freeze({ kind: 'remove', id: device.id, name: device.name }), message: null });
  }

  const removePhone = (id) => perform({
    busy: `remove:${id}`, scope: 'devices', req: phoneRequest('remove', id), reread: ['phone'],
    check: (s) => !s.phone.data?.devices.some((d) => d.id === id), done: ['removed', S.phone.saidRemoved], miss: ['stillThere', S.phone.stillThere],
  });

  // ---------- Telegram ----------
  const TG_FAIL = ['tgFailed', S.telegram.failed];

  function tgPair() {
    const t = state.telegram.data;
    if (!ready() || refuseOnPhone('telegram') || !t) return undefined;
    if (!t.tokenConfigured) { set({ message: say('tgNeedToken', 'telegram', 'error', S.telegram.needToken) }); return undefined; }
    return perform({
      busy: 'tg:pair', scope: 'telegram', req: telegramRequest('pair'), reread: ['telegram'], fail: TG_FAIL,
      check: (s) => s.telegram.data?.pairingCode !== null, done: ['tgPair', S.telegram.saidPair], miss: ['tgFailed', S.telegram.failed, 'error'],
    });
  }

  function tgTest() {
    if (!ready() || refuseOnPhone('telegram') || !state.telegram.data?.paired) return undefined;
    return perform({ busy: 'tg:test', scope: 'telegram', req: telegramRequest('test'), reread: ['telegram'], fail: TG_FAIL, check: () => true, done: ['tgTest', S.telegram.saidTest], miss: TG_FAIL });
  }

  /** Unpair ends the pairing (a new code is needed to come back): it opens a question first, like every other way of disconnecting. */
  function askUnpair() {
    if (!ready() || refuseOnPhone('telegram') || !state.telegram.data?.paired) return;
    set({ confirm: Object.freeze({ kind: 'tg-unpair' }), message: null });
  }

  const unpairTelegram = () => perform({
    busy: 'tg:unpair', scope: 'telegram', req: telegramRequest('unpair'), reread: ['telegram'], fail: TG_FAIL,
    check: (s) => s.telegram.data?.paired === false, done: ['tgUnpair', S.telegram.saidUnpair], miss: ['notPaired', S.telegram.notPaired],
  });

  // ---------- confirms ----------
  async function confirm() {
    const c = state.confirm;
    if (!ready() || !c) return;
    if (refuseOnPhone()) return;
    if (c.kind === 'disconnect') await disconnect(c.platform);
    else if (c.kind === 'fb-off') await fbOff();
    else if (c.kind === 'remove') await removePhone(c.id);
    else if (c.kind === 'tg-unpair') await unpairTelegram();
  }

  return Object.freeze({
    state: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    load, connect, askDisconnect, openToken, closeToken, submitToken, canSubmitToken, resetTrial, fbToggle, checkFb, serve, pair, hideCode, askRemove, tgPair, tgTest, askUnpair, confirm,
    cancel() { if (alive && state.confirm && !state.busy) set({ confirm: null }); },
    destroy() { alive = false; listeners.clear(); },
  });
}
