// R4-V2 P6-B2: the Inbox route. render(pageEl, rest, params, deps?) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document. The page loads the comments through inbox.api.js, keeps ONE immutable queue
// (pp-triage), repaints the whole page from it after every change, and sends each key and click to inbox.actions.js (Enter send, X drop,
// L later, U undo) or to the queue (J / K, pick, filter). deps (tests): say, load, server, appData, toast, copy, replaceUrl, wait, reduced, settings,
// setTimer, clearTimer.
//
// The ONE line the merge captain adds to ROUTES in public/v2/core/routes.js (it replaces the legacy `inbox` row):
//   { key: 'inbox', nav: 'inbox', title: S.titles.inbox, match: named('inbox'), kind: 'v2', load: () => import('../features/inbox/inbox.route.js') },
// and the one line in public/v2/css/v2.css (after the components imports):
//   @import url('./features/inbox.css') layer(features);
import { announce } from '../../core/a11y.js';
import { getAppData } from '../../core/store.js';
import { plural, fmt, reducedMotion } from '../../ui/button.js';
import { bindFieldCounters } from '../../ui/field.js';
import { toast } from '../../ui/pp-toast-region.js';
import { bindCategoryFilter } from '../../ui/category-filter.js';
import { bindTriage, current, makeQueue, mergeIn, select, setCat, step, visible } from '../../ui/pp-triage.js';
import { STRINGS } from '../../strings/en.js';
import { commentsApi, loadInbox, publishInboxCount } from './inbox.api.js';
import { createInboxActions } from './inbox.actions.js';
import { hashFor, parseView, planOf } from './inbox.model.js';
import { errorHtml, inboxHtml } from './inbox.view.js';
import { failText } from '../../core/request.js';

const T = STRINGS.inbox;
const LEAVE_MS = 180; // plan 3.4: the card leaves in 180 ms (the next one enters in 200 ms, CSS)
const CLICK_GAP_MS = 400; // two clicks on a send button closer than this are one (a double click: the next card is already under the mouse)
const KEYBOARD_MS = 300; // the on-screen keyboard takes about this long to rise; then the reply box is scrolled above it
const GUARDED = new Set(['keep', 'confirm-send', 'mark-sent']); // the buttons that send, or settle a send; Drop and the rest can be undone, so they are not held back
const FETCH_WAIT_MS = 4000; // after "Check for new comments": look again after 4 s, then after 8 s more, then stop
const FOCUS = Object.freeze({ primary: '.pp-tf-act .btn-primary', row: '[data-pick][aria-current="true"]', edit: '#draft-in', editButton: '[data-action="edit"]', heading: 'h1' });
const why = (err) => String(err?.message ?? err ?? '').trim();
const lazySettings = async () => (await import('../../core/dom.js')).state.settings ?? null;
let leftover = null; // an error said after the page was left (a send that failed): the next visit writes it on the page, once

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'inbox', nav: 'inbox', title: STRINGS.titles.inbox, match: (p) => p.name === 'inbox', kind: 'v2', load: () => import('./inbox.route.js') });

export async function render(pageEl, rest, params, deps = {}) {
  const doc = pageEl.ownerDocument;
  const win = doc.defaultView;
  const say = deps.say ?? announce;
  const loadData = deps.load ?? loadInbox;
  const server = deps.server ?? commentsApi();
  const appData = deps.appData ?? getAppData();
  const replaceUrl = deps.replaceUrl ?? ((hash) => win.history.replaceState(null, '', hash));
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const reduced = deps.reduced ?? reducedMotion;
  const now = deps.now ?? Date.now;
  const touch = deps.touch ?? (() => win.matchMedia?.('(hover: none)')?.matches === true);
  const view = parseView(params);

  let alive = true;
  let leaving = false; // the card is on its way out: keys wait (the next card is not drawn yet)
  let queue = makeQueue([]);
  let loaded = false; // the first load is in: before it the queue is empty and says nothing about the badge
  let ui = Object.freeze({ editing: false, editText: null, drafting: null, enter: false });
  let shownId = null;
  let nextFocus = null;
  const seen = new Set(); // every comment id this page has loaded: a refetch adds only the ones never seen
  let notice = leftover ? Object.freeze({ tone: 'error', text: leftover }) : null; // the sentence on the page: { tone: 'error' | 'info', text }
  leftover = null;
  let fetching = false; // a check for new comments is running
  let capped = false; // the server returned its limit of 200 rows, so the numbers are a floor

  // ---------- drawing ----------
  function describeFocus() {
    const el = doc.activeElement;
    if (!el || !pageEl.contains(el)) return null;
    if (el.id === 'draft-in') return FOCUS.edit;
    if (el.name === 'cat') return 'input[name="cat"]:checked';
    if (el.dataset?.pick) return FOCUS.row;
    return el.dataset?.action ? `[data-action="${el.dataset.action}"]` : null;
  }

  function paint(focus = 'same') {
    const sel = focus === 'same' ? describeFocus() : FOCUS[focus];
    pageEl.innerHTML = String(inboxHtml({ queue, stopped: Boolean(appData.store.get().snapshot?.stopped), notice, pending: actions.pendingList(), fetching, capped, ...ui }));
    ui = Object.freeze({ ...ui, enter: false });
    if (sel) pageEl.querySelector(sel)?.focus({ preventScroll: focus === 'primary' });
  }

  function onChange() {
    if (!alive) return;
    const id = current(queue)?.id ?? null;
    const moved = id !== shownId;
    shownId = id;
    if (moved) ui = Object.freeze({ ...ui, editing: false, editText: null, enter: true });
    paint(nextFocus ?? (moved ? (id ? 'primary' : 'heading') : 'same'));
    nextFocus = null;
    if (hashFor({ cat: queue.cat, id }) !== win.location.hash) replaceUrl(hashFor({ cat: queue.cat, id }));
    publishInboxCount(queue.items.length, { appData, win });
  }

  // ---------- doing ----------
  // Everything the page says it also writes on the page (an error stays until he dismisses it or does the next thing). A page that is gone keeps an error for the next visit.
  function report(kind, text) {
    say(kind, text);
    if (!alive) { if (kind === 'assertive') leftover = text; return; }
    notice = Object.freeze({ tone: kind === 'assertive' ? 'error' : 'info', text });
    paint('same');
  }

  const actions = createInboxActions({
    getQueue: () => queue, setQueue: (next) => { queue = next; }, api: server, toast: deps.toast ?? toast, say: report, wait,
    copy: deps.copy ?? (async (text) => { try { await win.navigator.clipboard.writeText(text); return true; } catch { return false; } }),
    setTimer: deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms)), clearTimer: deps.clearTimer ?? ((id) => clearTimeout(id)), onChange, alive: () => alive,
  });

  async function withLeave(dir, run) {
    const card = pageEl.querySelector('#tfocus');
    if (!card || reduced()) { await run(); return; }
    card.setAttribute('data-leaving', dir);
    leaving = true;
    await wait(LEAVE_MS);
    leaving = false;
    if (alive) await run();
    card.removeAttribute('data-leaving'); // when the card stayed (nothing left the queue) it comes back
  }

  const editedText = () => (ui.editing ? (pageEl.querySelector('#draft-in')?.value ?? ui.editText ?? '') : undefined); // the reply box, when it is open

  async function keep() {
    const item = current(queue);
    if (!item) return;
    const text = editedText();
    const plan = planOf(item);
    if (plan !== 'draft' || text !== undefined) {
      const blank = text !== undefined && !text.trim(); // nothing will leave: no animation, just the reminder
      await (blank ? actions.keep({ text }) : withLeave(plan === 'drop' ? 'left' : 'right', () => actions.keep({ text })));
      return;
    }
    ui = Object.freeze({ ...ui, drafting: item.id }); // writing a draft keeps the card; the button shows it is busy
    paint();
    try { await actions.keep({}); } finally {
      ui = Object.freeze({ ...ui, drafting: null });
      if (alive) paint('primary');
    }
  }

  function edit() {
    const item = current(queue);
    // A check card is not editable: what he would type could never replace the reply that may already be on the platform (it is only sent again as it is).
    if (!item || item.cat === 'flagged' || planOf(item) === 'check' || ui.editing) return;
    ui = Object.freeze({ ...ui, editing: true, editText: null });
    paint('edit');
  }

  function cancelEdit() {
    ui = Object.freeze({ ...ui, editing: false, editText: null });
    paint('editButton');
  }

  function look(change, focus) { // J / K / a click on a row / a filter change
    queue = change(queue);
    nextFocus = focus;
    onChange();
  }

  const DO = {
    keep, edit, cancelEdit, undo: () => actions.undo(),
    drop: () => withLeave('left', () => actions.drop()), later: () => withLeave('right', () => actions.later()),
    next: () => look((q) => step(q, 1), 'row'), prev: () => look((q) => step(q, -1), 'row'),
    catall: () => look((q) => setCat(q, 'all'), 'primary'),
    dismiss: () => { notice = null; paint('same'); },
  };

  function intent(name, arg) {
    if (!alive || leaving) return;
    if (name !== 'dismiss') notice = null; // the next thing he does ends the last sentence
    if (name === 'pick') look((q) => select(q, arg), 'primary');
    else DO[name]?.();
  }

  // ---------- checking for new comments ----------
  async function reloadNew() {
    try {
      const data = await loadData();
      capped = Boolean(data.capped);
      const fresh = data.items.filter((it) => !seen.has(it.id));
      fresh.forEach((it) => seen.add(it.id));
      if (!fresh.length || !alive) return 0;
      queue = mergeIn(queue, fresh);
      onChange();
      return fresh.length;
    } catch { return null; } // null = could not read them (0 = read them, none new)
  }

  async function lookForNew() {
    try { await server.fetchNow(); } catch (err) { report('assertive', failText(err, fmt(T.fetchFailed, { reason: why(err) }))); return; }
    report('polite', T.fetching);
    for (const ms of [FETCH_WAIT_MS, FETCH_WAIT_MS * 2]) { // bounded: two looks, then stop
      await wait(ms);
      if (!alive) return;
      const added = await reloadNew();
      if (added === null) { report('assertive', T.fetchReloadFailed); return; }
      if (added) { report('polite', plural(added, T.fetched)); return; }
    }
    report('polite', T.fetchedNone);
  }

  async function fetchNow() {
    if (fetching) return; // one check at a time: every click would queue another job
    fetching = true;
    paint('same');
    try {
      const settings = deps.settings === undefined ? await lazySettings().catch(() => null) : deps.settings;
      if (settings?.community?.fetchComments === false) report('polite', T.fetchOff);
      else await lookForNew();
    } finally {
      fetching = false;
      if (alive) paint('same');
    }
  }

  // ---------- start ----------
  async function begin() {
    try {
      const { items, capped: hit } = await loadData();
      capped = Boolean(hit);
      items.forEach((it) => seen.add(it.id));
      queue = makeQueue(items, { cat: view.cat, cur: view.id });
      loaded = true;
      shownId = current(queue)?.id ?? null;
      paint('none');
      publishInboxCount(queue.items.length, { appData, win });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      const what = failText(err, T.loadFailed);
      pageEl.innerHTML = String(errorHtml(what));
      say('assertive', what);
    }
  }

  pageEl.setAttribute('data-screen', 'inbox');
  const CLICK = { keep, edit, drop: DO.drop, later: DO.later, catall: DO.catall, fetch: fetchNow, retry: begin, dismiss: DO.dismiss, 'undo-send': (id) => actions.undoSend(id), 'confirm-send': (id) => actions.sendAgain(id, { text: editedText() }), 'mark-sent': (id) => actions.markSent(id) };
  let lastSendClick = -Infinity;
  pageEl.addEventListener('click', (e) => {
    const b = e.target?.closest?.('[data-action]');
    const [name, arg] = b && b.tagName !== 'A' ? String(b.dataset.action).split(':') : [];
    const run = name ? CLICK[name] : null;
    if (!run || leaving) return;
    e.preventDefault();
    if (GUARDED.has(name)) {
      if (now() - lastSendClick < CLICK_GAP_MS) return;
      lastSendClick = now();
    }
    if (name !== 'dismiss' && name !== 'fetch') notice = null;
    run(arg);
  });
  // a touch screen: the keyboard rises over the reply box, so once it has had time to rise the box is scrolled into the middle of what is left
  pageEl.addEventListener('focusin', (e) => {
    const box = e.target;
    if (box?.id !== 'draft-in' || !touch()) return;
    wait(KEYBOARD_MS).then(() => { if (alive) box.scrollIntoView?.({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' }); });
  });
  pageEl.addEventListener('input', (e) => { if (e.target?.id === 'draft-in') ui = Object.freeze({ ...ui, editText: e.target.value }); });
  bindFieldCounters(pageEl, say);
  const keys = bindTriage(pageEl, { doc, intent });
  const offFilter = bindCategoryFilter(pageEl, (value) => {
    notice = null;
    look((q) => setCat(q, value), 'same');
    say('polite', plural(visible(queue).length, T.catSaid));
  });
  // the shared app data sends app:counts every time it loads, with the Inbox number it read from the server. A send waiting out its Undo time
  // is not on the server yet, so while this page is open its own number wins: answer any other number (or none) with the page's.
  const onCounts = (e) => { if (alive && loaded && e.detail && e.detail.inbox !== queue.items.length) publishInboxCount(queue.items.length, { appData, win }); };
  win.addEventListener('app:counts', onCounts);

  await begin();
  return {
    destroy: () => {
      alive = false;
      keys.destroy();
      offFilter();
      win.removeEventListener('app:counts', onCounts);
      actions.flush(); // a reply he sent is sent, even if he left inside the undo time
    },
  };
}
