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
  const listed = () => state.keys.status === 'ready'; // nothing is asked or sent about a slot while the list is not known: a question that cannot be seen must not wait
  const refuseOnPhone = (scope) => {
    if (!phone()) return false;
    set({ confirm: null, message: say('laptop', scope) });
    return true;
  };
  const stateOf = (slot) => slotState(state.keys.data, slot);
  const nameOf = (slot) => wordsOf(slot)?.label ?? '';

  /**
   * One read of the list. It returns what ITS OWN answer was (a `part`), also when a newer read has taken over and this answer is dropped: a change
   * says its sentence from the list it read back itself. A list that cannot be read closes a question that was open (it could not be seen any more).
   */
  async function readList() {
    reads += 1;
    const mine = reads;
    const current = () => alive && mine === reads;
    let own;
    try {
      const data = readKeys(await readSecrets(request), { timeZone });
      own = data ? part('ready', data) : part('failed', null, 'other');
    } catch (err) {
      own = part('failed', null, errorKind(err));
    }
    if (current()) set(own.status === 'ready' ? { keys: own } : { keys: own, confirm: null });
    return own;
  }

  async function load() {
    if (!alive) return;
    set({ keys: state.keys.data ? state.keys : part('loading'), message: null });
    await readList();
  }

  /**
   * One change: send it, read the list again, and say what THAT read showed (never the list from before the write, and never a guess from the error:
   * the app may have applied a change whose answer was lost). `done` / `miss` are [kind, text, tone?] for "it shows what was asked" and "it does not";
   * `lost` is the same for an answer that was lost (offline, or an app error) while the list shows what was asked; `fail` is the [kind, text] an error
   * of the app is told as. A refusal (not the laptop, stale page) changed nothing and says so. The body's text is wiped at the end, whatever happened.
   */
  async function perform({ slot, req, body = undefined, check, done, miss, lost, fail = null }) {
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
    const own = await readList();
    if (!alive) return;
    const shows = (name) => slotState(own.data, name);
    let message;
    if (failure === 'laptop' || failure === 'stale') message = say(failure, slot);
    else if (own.status !== 'ready') message = say('unread', slot);
    else if (failure && check(shows)) message = say(lost[0], slot, lost[2] ?? 'info', lost[1]);
    else if (failure) message = failure === 'other' && fail ? say(fail[0], slot, 'error', fail[1]) : say(failure, slot);
    else if (check(shows)) message = say(done[0], slot, 'ok', done[1]);
    else message = say(miss[0], slot, miss[2] ?? 'error', miss[1]);
    set({ busy: null, message });
  }

  /** The save itself: the key text is checked, put in the body of one request and dropped. `replacing` = the slot held a key when it was asked. */
  function send(slot, checkedValue, replacing) {
    const name = nameOf(slot);
    return perform({
      slot, req: keyRequest('save', slot), body: keyBodyOf(checkedValue), check: (shows) => shows(slot) === 'saved',
      done: ['saved', fill(K.said.saved, { name })], miss: ['notSaved', fill(K.said.notSaved, { name })], fail: ['rejected', K.errors.rejected],
      lost: replacing ? ['replaceUnsure', fill(K.said.replaceUnsure, { name })] : ['savedMaybe', fill(K.said.savedMaybe, { name })],
    });
  }

  /** The first save of a slot that is not set (or whose saved file cannot be read). The page has already emptied its field. */
  async function save(name, raw) {
    const slot = slotOf(name);
    if (!slot || !ready() || refuseOnPhone(slot) || !listed()) return;
    if (KEEPS_OLD.has(stateOf(slot))) return; // a slot that may hold a key is only replaced through the confirm
    let checked = keyCheck(raw);
    raw = null;
    if (!checked.ok) { set({ message: say(checked.kind, slot) }); return; }
    let value = checked.value;
    checked = null;
    const sending = send(slot, value, false); // the request is built before it returns; the text is dropped here, not when the answer comes
    value = null;
    await sending;
  }

  /** Replace: the pasted text is only checked now (it stays in the page's field until the person confirms); nothing is sent. */
  function askReplace(name, raw) {
    const slot = slotOf(name);
    if (!slot || !ready() || refuseOnPhone(slot) || !listed() || !KEEPS_OLD.has(stateOf(slot))) return;
    const checked = keyCheck(raw);
    raw = null;
    if (!checked.ok) { set({ confirm: null, message: say(checked.kind, slot) }); return; }
    set({ confirm: Object.freeze({ kind: 'replace', name: slot }), message: null });
  }

  function askRemove(name) {
    const slot = slotOf(name);
    if (!slot || !ready() || refuseOnPhone(slot) || !listed() || stateOf(slot) === 'missing') return;
    set({ confirm: Object.freeze({ kind: 'remove', name: slot }), message: null });
  }

  const removeKey = (slot) => {
    const done = ['removed', fill(K.said.removed, { name: nameOf(slot) })];
    return perform({
      slot, req: keyRequest('remove', slot), check: (shows) => shows(slot) === 'missing',
      done, lost: done, miss: ['stillSaved', fill(K.said.stillSaved, { name: nameOf(slot) }), 'info'],
    });
  };

  /** Confirm: a remove sends its request; a replace takes the text the page just emptied its field of (checked again, since it may have changed). */
  async function confirm(raw) {
    const c = state.confirm;
    if (!ready() || !c || refuseOnPhone(c.name)) return;
    if (!listed()) { set({ confirm: null }); return; } // the list is not known now: the question cannot be seen, so it is not answered
    if (c.kind === 'remove') { await removeKey(c.name); return; }
    let checked = keyCheck(raw);
    raw = null;
    if (!checked.ok) { set({ confirm: null, message: say(checked.kind, c.name) }); return; }
    let value = checked.value;
    checked = null;
    const sending = send(c.name, value, true);
    value = null;
    await sending;
  }

  return Object.freeze({
    state: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    load, save, askReplace, askRemove, confirm,
    cancel() { if (alive && state.confirm && !state.busy) set({ confirm: null }); },
    /** May the page take a typed key out of its field now? (A press that sends nothing must leave the text where it is.) */
    canTake: () => ready() && listed() && !phone(),
    destroy() { alive = false; listeners.clear(); },
  });
}
