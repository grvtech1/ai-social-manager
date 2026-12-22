// App v5 (UI3 Settings B3, System): what the Series list card does, with no DOM in it (so the rules run under node --test).
//   - The list comes from what the page already read when it opened: opening sends nothing. A list that could not be read (or is damaged) is "not known":
//     nothing is shown as saved, nothing can be sent, and Try again reads it once.
//   - Typing, adding a series and removing one change a DRAFT only. Remove asks first (the page starts focus on Cancel). Nothing is sent until Save series.
//   - Typing does not tell the page to draw again (the boxes being typed in must never be drawn over): only adding, removing, discarding, reading and
//     saving change `rev`, the number that says "draw the list again".
//   - Save checks the draft first (the app's own limits, no stricter): a problem is named in plain words and nothing is sent. A list that is the same as
//     the saved one sends nothing. Otherwise ONE request is sent, with only { series }; then the list is read again and the message says what THAT read
//     shows, never a guess from the answer (the app may have applied a change whose answer was lost).
//   - One request at a time (a double press sends one), also while another part of the page has one running (`blocked`). A phone sends nothing.
// Every message comes from a code or from the list read back; the app's own words are never shown.
import { series as S } from '../../strings/en.series.js';
import { errorKind } from './accounts.model.js';
import {
  LIMITS, FIELD_NAMES, readSeries, draftOf, blankItem, listOf, sameList, checkDraft, problemsOf, requestOf, itemWords, refusalText, sizeWords,
} from './series.model.js';
import { readSettingsSeries, sendSeries } from './series.api.js';

const FIELDS = new Map(FIELD_NAMES.map((f) => [f, f]));
const fill = (template, vars) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (Object.hasOwn(vars, key) ? String(vars[key]) : whole));
const say = (kind, text, tone = 'error', extra = {}) => Object.freeze({ tone, kind, text, retry: false, reload: kind === 'stale', ...extra });
const errorSay = (kind) => say(kind, S.errors[kind], 'error', { retry: kind === 'unread' });
const FAILED = (kind) => Object.freeze({ status: 'failed', kind });
const readKind = (err) => { const kind = errorKind(err); return kind === 'offline' || kind === 'stale' ? kind : 'unread'; }; // why a read failed (the page words it)
const failedRead = (own) => (own.kind === 'stale' ? 'stale' : 'unread'); // the sentence for a read that failed while a list is known: out of date offers Reload page, else Try again

/**
 * createSeriesController({ request, initial, phone, onPhone, blocked }): request(method, path, body) is the Settings screen's request function; `initial` is
 * the page's `settings.series` as it read it; phone() says whether this page is limited to a phone's rights; onPhone() is called when the app says "laptop
 * only"; blocked() says another part of the page has a request running.
 * Returns { state, subscribe, load, edit, add, askRemove, confirmRemove, cancel, revert, save, dirty, destroy }.
 */
export function createSeriesController({ request, initial, phone = () => false, onPhone = () => {}, blocked = () => false }) {
  let alive = true;
  let uids = 0;
  let reads = 0; // the newest read wins: an older, slower answer is dropped
  const listeners = new Set();
  const nextUid = () => `s${(uids += 1)}`;
  const first = readSeries(initial);
  let state = Object.freeze({
    saved: first, status: first ? 'ready' : 'failed', kind: first ? null : 'unread',
    draft: first ? draftOf(first, nextUid) : Object.freeze([]), rev: 0, touched: 0, busy: false, confirm: null, message: null, focus: null,
  });

  const set = (patch) => {
    if (!alive) return;
    state = Object.freeze({ ...state, ...patch });
    for (const fn of [...listeners]) fn(state);
  };
  // Can a press be carried out now? Not while this card has its own request running (a second press is the same press) and not while another part of the
  // page has one: then the press says why, in plain words, instead of doing nothing.
  const idle = () => {
    if (!alive || state.busy) return false;
    if (!blocked()) return true;
    set({ message: say('waiting', S.wait, 'info') });
    return false;
  };
  const known = () => state.status === 'ready' && state.saved !== null;
  const itemAt = (uid) => (typeof uid === 'string' ? state.draft.find((d) => d.uid === uid) ?? null : null);
  const refuseOnPhone = () => {
    if (!phone()) return false;
    set({ confirm: null, message: say('laptop', S.errors.laptop) });
    return true;
  };
  const dirty = () => known() && !sameList(listOf(state.draft), state.saved);
  const fresh = (list, patch = {}) => ({ saved: list, status: 'ready', kind: null, draft: draftOf(list, nextUid), rev: state.rev + 1, confirm: null, ...patch });

  /** One read of the list: { list } or { kind }, and `current` (false when a newer read has taken over: the caller then draws nothing, but its own sentence may still use the answer). */
  async function readList() {
    reads += 1;
    const mine = reads;
    let own;
    try {
      const list = readSeries(await readSettingsSeries(request));
      own = list ? { list } : { kind: 'unread' };
    } catch (err) {
      own = { kind: readKind(err) };
    }
    return { ...own, current: alive && mine === reads };
  }

  async function load() {
    if (!alive) return;
    const own = await readList();
    if (!own.current) return;
    if (!own.list) { set(state.saved ? { message: errorSay(failedRead(own)) } : FAILED(own.kind)); return; }
    // Reading never throws away what was typed: a draft with unsaved changes stays, and only the saved list is replaced.
    set(state.draft.length && dirty() ? { saved: own.list, status: 'ready', kind: null, message: null } : { ...fresh(own.list), message: null });
  }

  function edit(uid, field, value) {
    const item = itemAt(uid);
    const key = typeof field === 'string' ? FIELDS.get(field) : undefined;
    if (!alive || !item || !key || !known() || phone()) return;
    const typed = key === 'needsDemo' ? value === true : String(value ?? '');
    const draft = Object.freeze(state.draft.map((d) => (d === item ? Object.freeze({ ...d, [key]: typed }) : d)));
    state = Object.freeze({ ...state, draft, touched: state.touched + 1 }); // silent: the page is not told, so the box being typed in is not drawn again
    if (state.message) set({ message: null });
  }

  function add() {
    if (!known() || !idle() || refuseOnPhone()) return;
    if (state.draft.length >= LIMITS.items.max) { set({ message: say('atMost', sizeWords('many')) }); return; }
    const item = blankItem(nextUid());
    set({
      draft: Object.freeze([...state.draft, item]), rev: state.rev + 1, confirm: null, focus: Object.freeze({ uid: item.uid, field: 'id' }),
      message: say('added', fill(S.said.added, { item: fill(S.itemTitle, { n: state.draft.length + 1 }) }), 'info'),
    });
  }

  function askRemove(uid) {
    if (!known() || !itemAt(uid) || !idle() || refuseOnPhone()) return;
    if (state.draft.length <= LIMITS.items.min) { set({ confirm: null, message: say('atLeast', sizeWords('few')) }); return; }
    set({ confirm: Object.freeze({ uid }), message: null });
  }

  function confirmRemove() {
    const c = state.confirm;
    if (!c || !idle() || refuseOnPhone()) return;
    const index = state.draft.findIndex((d) => d.uid === c.uid);
    if (index < 0) { set({ confirm: null }); return; }
    const words = itemWords(state.draft, index);
    set({
      draft: Object.freeze(state.draft.filter((d) => d.uid !== c.uid)), rev: state.rev + 1, confirm: null, focus: Object.freeze({ uid: null, field: 'add' }),
      message: say('removed', fill(S.said.removed, { item: words }), 'info'),
    });
  }

  function revert() {
    if (!known() || !idle() || refuseOnPhone()) return;
    set({ ...fresh(state.saved), message: say('discarded', S.said.discarded, 'info') });
  }

  /** The message after a write, from the list read back (`own`) and what was sent (`list`). `failure` is the kind of the error, or null. */
  function afterWrite({ failure, err, own, list, draft }) {
    if (failure === 'laptop' || failure === 'stale') return { message: failure === 'laptop' ? say('laptop', S.errors.laptop) : errorSay('stale') };
    if (!own.list) return { message: errorSay(failedRead(own)) };
    const shows = sameList(own.list, list);
    if (!failure && shows) return { message: say('saved', fill(S.said.saved, { n: own.list.length }), 'ok'), clean: true };
    if (!failure) return { message: say('notKept', S.said.notKept) };
    if (shows) return { message: say('savedMaybe', S.said.savedMaybe, 'info'), clean: true };
    if (err?.code === 'validation_failed') {
      const found = problemsOf(err.problems, draft);
      const first = found.items[0];
      return { message: say('refused', refusalText(found, draft)), focus: first ? Object.freeze({ uid: first.uid, field: first.field }) : null };
    }
    return { message: errorSay(failure === 'offline' ? 'offline' : 'other') };
  }

  async function save() {
    if (!known() || !idle() || refuseOnPhone()) return;
    const checked = checkDraft(state.draft);
    if (checked.problems.length || checked.count) {
      const first = checked.problems[0];
      set({ confirm: null, message: say('refused', refusalText({ items: checked.problems, count: checked.count }, state.draft)), focus: first ? Object.freeze({ uid: first.uid, field: first.field }) : state.focus });
      return;
    }
    const list = listOf(state.draft);
    if (sameList(list, state.saved)) { set({ message: say('nothing', S.said.nothing, 'info') }); return; }
    const sent = { draft: state.draft, touched: state.touched };
    set({ busy: true, confirm: null, message: say('saving', S.saving, 'info') });
    let failure = null;
    let err = null;
    try {
      await sendSeries(request, requestOf(list));
    } catch (error) {
      err = error;
      failure = errorKind(error);
      if (failure === 'laptop' && alive) onPhone();
    }
    if (!alive) return;
    const own = await readList();
    if (!alive) return;
    const out = afterWrite({ failure, err, own, list, draft: sent.draft });
    const patch = { busy: false, message: out.message, focus: out.focus ?? null };
    if (own.list) {
      const typedSince = state.touched !== sent.touched; // a newer edit made while the save ran is kept
      set(out.clean && !typedSince ? { ...fresh(own.list), ...patch } : { saved: own.list, status: 'ready', kind: null, ...patch });
    } else set(patch);
  }

  return Object.freeze({
    state: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    load, edit, add, askRemove, confirmRemove, save, revert,
    cancel() { if (alive && state.confirm && !state.busy) set({ confirm: null }); },
    dirty,
    destroy() { alive = false; listeners.clear(); },
  });
}
