// App v5 (UI3 Settings slice C1, keys): what the keys part does, with no DOM in it (so the rules run under node --test).
//   - It reads the list of keys (GET /api/secrets) and shows only "saved", "not set" or "not known" for each of the 24 slots. A key is never shown, not
//     even to its owner; a damaged answer is "not known", never "saved". After EVERY change it reads the list again and says what that shows.
//   - A first save (a slot that is not set) goes straight through. Replacing and removing a key open a confirm first (the page starts focus on
//     Cancel); nothing is sent until it is confirmed.
//   - One request at a time (a double press sends one), also while the accounts part of the page has one running (`blocked`).
//   - A phone sends nothing: it only sees which keys are saved. The three sign-in tokens are never touched here.
//   - A pasted key travels once, in the body of one request. The page empties its field BEFORE it calls us; here it is checked, put in the body,
//     and the body's text is wiped when the request ends. It is in no state, no message and no error.
// Every message comes from a code or from the state read back; the app's own words are never shown.
import { keys as K } from '../../strings/en.keys.js';
import { fill } from './accounts.model.js';
import { slotOf, readKeys, slotState, keyRequest, keyBodyOf, keyCheck, errorKind, wordsOf } from './keys.model.js';
import { readSecrets, sendKey } from './keys.api.js';

const RETRY = new Set(['offline', 'other', 'unread']);
const say = (kind, scope = 'group', tone = 'error', text = K.errors[kind]) => Object.freeze({ tone, kind, scope, text, retry: tone === 'error' && RETRY.has(kind), reload: tone === 'error' && kind === 'stale' });
const part = (status = 'idle', data = null, kind = null) => Object.freeze({ status, data, kind });
const KEEPS_OLD = new Set(['saved', 'unknown']); // a slot that may hold a key: replacing it asks first

/**
 * createKeysController({ request, phone, onPhone, blocked, timeZone }): request(method, path, body) is the Settings screen's request function;
 * phone() says whether this page is limited to a phone's rights; onPhone() is called when the app says "laptop only"; blocked() says another part
 * of the page has a request running. Returns { state, subscribe, load, save, askReplace, askRemove, confirm, cancel, canTake, destroy }.
 */
export function createKeysController({ request, phone = () => false, onPhone = () => {}, blocked = () => false, timeZone }) {
  let state = Object.freeze({ keys: part(), confirm: null, busy: null, message: null });
  let alive = true;
  let reads = 0; // the newest read wins: an older, slower answer is dropped
  const listeners = new Set();

  const set = (patch) => {
    if (!alive) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn(state);
  };
  const ready = () => alive && !state.busy && !blocked();
  const refuseOnPhone = (scope) => {
    if (!phone()) return false;
    set({ confirm: null, message: say('laptop', scope) });
    return true;
  };
  const stateOf = (slot) => slotState(state.keys.data, slot);
  const nameOf = (slot) => wordsOf(slot)?.label ?? '';

  async function readList() {
    reads += 1;
    const mine = reads;
    const current = () => alive && mine === reads;
    try {
      const data = readKeys(await readSecrets(request), { timeZone });
      if (current()) set({ keys: data ? part('ready', data) : part('failed', null, 'other') });
    } catch (err) {
      if (current()) set({ keys: part('failed', null, errorKind(err)) });
    }
  }

  async function load() {
    if (!alive) return;
    set({ keys: state.keys.data ? state.keys : part('loading'), message: null });
    await readList();
  }

  /**
   * One change: send it, read the list again, and say what the list read back shows. `done` / `miss` are [kind, text, tone?] for "it shows what
   * was asked" and "it does not"; `fail` is the [kind, text] an error of the app (not laptop, stale, offline) is told as. The body's text is wiped at the end.
   */
  async function perform({ slot, req, body = undefined, check, done, miss, fail = null }) {
    if (!req) return;
    set({ busy: slot, confirm: null, message: null });
    let failure = null;
    try {
      await sendKey(request, req, body);
    } catch (err) {
      failure = errorKind(err);
      if (failure === 'laptop' && alive) onPhone();
    } finally {
      if (body) body.value = null; // the key is gone with the request
      body = undefined;
    }
    if (!alive) return;
    await readList();
    if (!alive) return;
    let message;
    if (failure) message = failure === 'other' && fail ? say(fail[0], slot, 'error', fail[1]) : say(failure, slot);
    else if (state.keys.status !== 'ready') message = say('unread', slot);
    else if (check()) message = say(done[0], slot, 'ok', done[1]);
    else message = say(miss[0], slot, miss[2] ?? 'error', miss[1]);
    set({ busy: null, message });
  }

  /** The save itself: the key text is checked, put in the body of one request and dropped. */
  function send(slot, checkedValue) {
    const name = nameOf(slot);
    return perform({
      slot, req: keyRequest('save', slot), body: keyBodyOf(checkedValue), check: () => stateOf(slot) === 'saved',
      done: ['saved', fill(K.said.saved, { name })], miss: ['notSaved', fill(K.said.notSaved, { name })], fail: ['rejected', K.errors.rejected],
    });
  }

  /** The first save of a slot that is not set (or whose saved file cannot be read). The page has already emptied its field. */
  async function save(name, raw) {
    const slot = slotOf(name);
    if (!slot || !ready() || refuseOnPhone(slot)) return;
    if (KEEPS_OLD.has(stateOf(slot))) return; // a slot that may hold a key is only replaced through the confirm
    let checked = keyCheck(raw);
    raw = null;
    if (!checked.ok) { set({ message: say(checked.kind, slot) }); return; }
    let value = checked.value;
    checked = null;
    const sending = send(slot, value); // the request is built before it returns; the text is dropped here, not when the answer comes
    value = null;
    await sending;
  }

  /** Replace: the pasted text is only checked now (it stays in the page's field until the person confirms); nothing is sent. */
  function askReplace(name, raw) {
    const slot = slotOf(name);
    if (!slot || !ready() || refuseOnPhone(slot) || !KEEPS_OLD.has(stateOf(slot))) return;
    const checked = keyCheck(raw);
    raw = null;
    if (!checked.ok) { set({ confirm: null, message: say(checked.kind, slot) }); return; }
    set({ confirm: Object.freeze({ kind: 'replace', name: slot }), message: null });
  }

  function askRemove(name) {
    const slot = slotOf(name);
    if (!slot || !ready() || refuseOnPhone(slot) || stateOf(slot) === 'missing') return;
    set({ confirm: Object.freeze({ kind: 'remove', name: slot }), message: null });
  }

  const removeKey = (slot) => perform({
    slot, req: keyRequest('remove', slot), check: () => stateOf(slot) === 'missing',
    done: ['removed', fill(K.said.removed, { name: nameOf(slot) })], miss: ['stillSaved', fill(K.said.stillSaved, { name: nameOf(slot) }), 'info'],
  });

  /** Confirm: a remove sends its request; a replace takes the text the page just emptied its field of (checked again, since it may have changed). */
  async function confirm(raw) {
    const c = state.confirm;
    if (!ready() || !c || refuseOnPhone(c.name)) return;
    if (c.kind === 'remove') { await removeKey(c.name); return; }
    let checked = keyCheck(raw);
    raw = null;
    if (!checked.ok) { set({ confirm: null, message: say(checked.kind, c.name) }); return; }
    let value = checked.value;
    checked = null;
    const sending = send(c.name, value);
    value = null;
    await sending;
  }

  return Object.freeze({
    state: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    load, save, askReplace, askRemove, confirm,
    cancel() { if (alive && state.confirm && !state.busy) set({ confirm: null }); },
    /** May the page take a typed key out of its field now? (A press that sends nothing must leave the text where it is.) */
    canTake: () => ready() && !phone(),
    destroy() { alive = false; listeners.clear(); },
  });
}
