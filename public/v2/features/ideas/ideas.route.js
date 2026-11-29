// R4-V2 P6-B3: the Ideas route. render(pageEl, rest, params) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document (except the key listener and the dialog check, which are the page's keyboard).
// The page is a triage: Start video (Enter) sends the open idea to writing, Later (L) moves it to the back, Drop (X) removes it with a real
// Undo (U): the server cannot un-drop, so a drop is held for 10 seconds and only then sent. While it is held the page asks, never blocking, WHY
// (five plain chips + Skip, or R to jump to them): the answer rides on the same send as the reason the server stores. Later is kept in this browser.
//
// The ONE line the merge captain puts in ROUTES in public/v2/core/routes.js (it replaces the legacy `ideas` row):
//   { key: 'ideas', nav: 'ideas', title: S.titles.ideas, match: named('ideas'), kind: 'v2', load: () => import('../features/ideas/ideas.route.js') },
// and the one line in public/v2/css/v2.css (after the components imports):
//   @import url('./features/ideas.css') layer(features);
import { announce } from '../../core/a11y.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';
import { isTyping } from '../../core/keys.js';
import { toast as pageToast } from '../../ui/pp-toast-region.js';
import { loading } from '../../ui/state.js';
import { fmt } from '../../ui/button.js';
import { STRINGS as S } from '../../strings/en.js';
import { factPackRows } from '../../../js/factpack-view.js';
import * as M from './ideas.model.js';
import { loadIdeas, startTopic, dropTopic, startOwn, runResearch, loadFactPack, writingOf, readSettings } from './ideas.api.js';
import { pageHtml, writingHtml, reasonHtml, headerHtml, loadFailedHtml, factsHtml } from './ideas.view.js';
import { applyLater, rememberLater, forgetLater, pruneLater, readLater, writeLater } from './ideas.later.js';
import { openOwnSheet } from './ideas.own-sheet.js';
import { failText } from '../../core/request.js';

const T = S.ideas;
const DIALOG_OPEN = 'dialog[open], [role="dialog"][aria-modal="true"]';

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'ideas', nav: 'ideas', title: S.titles.ideas, match: (p) => p.name === 'ideas', kind: 'v2', load: () => import('./ideas.route.js') });

const safeStorage = (win) => { try { return win.localStorage ?? null; } catch { return null; } }; // reading it can throw when storage is blocked

/** deps (tests): api(method, path, body), appData, load, say(kind, text), toast, openOwn, win, timers, storage. */
export async function render(pageEl, rest, params, deps = {}) {
  const call = deps.api ?? lazyApi;
  const appData = deps.appData ?? getAppData();
  const load = deps.load ?? loadIdeas;
  const say = deps.say ?? announce;
  const toast = deps.toast ?? pageToast;
  const openOwn = deps.openOwn ?? openOwnSheet;
  const doc = pageEl.ownerDocument;
  const win = deps.win ?? doc.defaultView ?? globalThis;
  const timers = deps.timers ?? globalThis;
  const storage = deps.storage !== undefined ? deps.storage : safeStorage(win);

  const cfg = await (deps.settings === undefined ? readSettings() : Promise.resolve(deps.settings)).catch(() => null);

  let alive = true;
  let q = M.createQueue([]);
  let writing = null;
  let workerPaused = false;
  let laterIds = []; // ideas he put off, kept in this browser (ideas.later.js)
  let reasonState = null; // the "why drop it?" box: { state: 'ask', id, title } | { state: 'saved', id, label } | null
  let errorText = ''; // the last failure, kept on the page (a repaint must not hide it); live regions are for screen readers only
  const ownTopics = new Map(); // title -> topic id, so a retry of a failed start does not make the topic twice
  const view = () => M.queueView(q);

  // ---------- painting ----------
  function focusRow(id) {
    const row = [...pageEl.querySelectorAll('[data-pick]')].find((el) => el.dataset.pick === id);
    if (row) { row.focus({ preventScroll: true }); row.scrollIntoView?.({ block: 'nearest' }); } else pageEl.querySelector('h1')?.focus({ preventScroll: true });
  }
  function paint(focusId) {
    pageEl.innerHTML = String(pageHtml(view(), writing, { reason: reasonState, settings: cfg }));
    showText(errorText);
    if (focusId !== undefined) focusRow(focusId);
  }
  function showText(text) {
    const el = pageEl.querySelector('#id-error');
    if (el) { el.textContent = text; el.hidden = text === ''; }
  }
  function showError(text) {
    errorText = text;
    showText(text);
    say('assertive', text);
  }
  const clearError = () => { errorText = ''; showText(''); };
  function updateWriting() {
    const next = writingOf(appData.store.get().snapshot);
    writing = next.writing;
    workerPaused = next.workerPaused;
    const el = pageEl.querySelector('#id-writing');
    if (el) el.outerHTML = String(writingHtml(writing));
  }

  function showReason() {
    const el = pageEl.querySelector('#id-reason');
    if (el) el.outerHTML = String(reasonHtml(reasonState));
  }
  const forgetReason = (id) => { if (reasonState?.id === id) { reasonState = null; showReason(); } };
  function forget(id) {
    if (!laterIds.includes(id)) return;
    laterIds = forgetLater(laterIds, id);
    writeLater(storage, laterIds);
  }

  // ---------- the moves ----------
  const select = (next) => { if (next === q) return; q = next; paint(q.cur); };

  const commit = M.createCommitWindow({
    timers,
    commit: async (p) => { p.toast?.dismiss(); forgetReason(p.id); await dropTopic(call, p.id, p.reason); },
    onError: (err, p) => {
      if (!alive) return;
      q = M.restore(q, p.item, p.index);
      paint(p.item.id);
      showError(failText(err, fmt(T.toasts.dropFailed, { why: err.message })));
    },
  });

  async function start() {
    const { q: after, item, index } = M.settle(q);
    if (!item) return;
    clearError();
    forget(item.id);
    q = after;
    paint(q.cur);
    try {
      await startTopic(call, item.id);
      toast(workerPaused ? T.toasts.startedPaused : T.toasts.started);
      await appData.load({ force: true });
      if (alive) updateWriting();
    } catch (err) {
      if (!alive) return;
      q = M.restore(q, item, index);
      paint(item.id);
      showError(failText(err, fmt(T.toasts.startFailed, { why: err.message })));
    }
  }

  function drop() {
    const { q: after, item, index } = M.settle(q);
    if (!item) return;
    clearError();
    forget(item.id);
    q = after;
    reasonState = { state: 'ask', id: item.id, title: item.title };
    paint(q.cur);
    commit.stage({ id: item.id, item, index, toast: null, reason: null });
    // the toast is added to what is held, so the window can close it when its 10 seconds end
    commit.amend({ toast: toast(T.toasts.dropped, { announce: T.toasts.droppedAnnounce, undo: { label: T.toasts.undo, onUndo: undo } }) });
  }

  function undo() {
    const held = commit.undo();
    if (!held) return false;
    held.toast?.dismiss();
    if (reasonState?.id === held.id) reasonState = null;
    q = M.restore(q, held.item, held.index);
    paint(held.item.id);
    toast(T.toasts.undone);
    return true;
  }

  function later() {
    if (view().left < 2) return;
    const putOff = q.cur;
    q = M.defer(q);
    laterIds = rememberLater(laterIds, putOff);
    writeLater(storage, laterIds);
    paint(q.cur);
    toast(T.toasts.later);
  }

  /** One of the five chips: the reason joins the drop that is still held (so Undo stays real); a late click re-sends the drop with it. */
  function chooseReason(value) {
    const choice = M.DROP_REASONS.find((r) => r.value === value);
    if (!choice || reasonState?.state !== 'ask') return;
    const { id } = reasonState;
    const held = commit.pending()?.id === id && commit.amend({ reason: value });
    reasonState = { state: 'saved', id, label: T.reason.labels[choice.key] }; // the id stays, so Undo (which clears the box for its own drop) clears this too
    showReason();
    focusRow(q.cur);
    if (!held) dropTopic(call, id, value).catch((err) => { if (alive) showError(failText(err, fmt(T.toasts.dropFailed, { why: err.message }))); });
  }
  function skipReason() {
    reasonState = null;
    showReason();
    focusRow(q.cur);
  }
  const reasonFocus = () => { pageEl.querySelector('[data-reason]')?.focus({ preventScroll: true }); };

  async function own() {
    const { closed } = openOwn({ start: (title) => startOwn(call, title, ownTopics), say, doc });
    const result = await closed;
    if (!result?.ok || !alive) return;
    toast(workerPaused ? T.toasts.startedPaused : T.toasts.started);
    await appData.load({ force: true });
    if (alive) updateWriting();
  }

  async function research() {
    clearError();
    try {
      await runResearch(call);
      toast(T.actions.researchQueued);
    } catch (err) {
      showError(failText(err, fmt(T.actions.researchFailed, { why: err.message })));
    }
  }

  async function init() {
    pageEl.innerHTML = `${headerHtml(null)}${loading({ shape: 'list' })}`;
    try {
      const data = await load({ appData });
      if (!alive) return;
      writing = data.writing;
      workerPaused = data.workerPaused;
      laterIds = pruneLater(readLater(storage), data.ideas);
      q = M.createQueue(applyLater(data.ideas, laterIds), { capped: data.capped });
      paint();
    } catch (err) {
      if (!alive || err?.name === 'AbortError') return;
      const what = failText(err, T.loadFailed);
      pageEl.innerHTML = String(loadFailedHtml(what));
      say('assertive', what);
    }
  }

  const actions = { start, drop, later, own, research, retry: init, undo, reason: reasonFocus, 'reason-skip': skipReason, next: () => select(M.step(q, 1)), previous: () => select(M.step(q, -1)) };

  // ---------- events ----------
  pageEl.addEventListener('click', async (ev) => {
    const row = ev.target?.closest?.('[data-pick]');
    if (row) { select(M.pick(q, row.dataset.pick)); return; }
    const chip = ev.target?.closest?.('[data-reason]');
    if (chip) { chooseReason(chip.dataset.reason); return; }
    const el = ev.target?.closest?.('[data-action]');
    const run = actions[el?.getAttribute('data-action')];
    if (!run || el.getAttribute('aria-busy') === 'true') return;
    ev.preventDefault();
    el.setAttribute('aria-busy', 'true');
    try { await run(); } finally { el.removeAttribute?.('aria-busy'); }
  });

  // the fact check loads the first time its box is opened (toggle does not bubble: it is caught on the way down)
  pageEl.addEventListener('toggle', async (ev) => {
    const box = ev.target;
    if (!box.matches?.('details[data-facts]') || !box.open || box.dataset.loaded) return;
    box.dataset.loaded = '1';
    const out = box.querySelector('.id-facts-body');
    out.textContent = T.facts.loading;
    try {
      const pack = await loadFactPack(call, box.dataset.facts);
      if (alive) out.innerHTML = String(factsHtml(factPackRows(pack)));
    } catch (err) {
      if (!alive) return;
      box.dataset.loaded = '';
      out.textContent = fmt(T.facts.failed, { why: err.message });
    }
  }, true);

  const onKey = (ev) => {
    if (ev.defaultPrevented || ev.isComposing || ev.repeat) return; // a held key must never start ten videos
    const target = ev.target;
    const action = M.triageKey(ev, {
      singleKeys: doc.documentElement.dataset.singleKeys !== 'off',
      typing: isTyping(target),
      dialogOpen: Boolean(doc.querySelector(DIALOG_OPEN)),
      interactive: Boolean(target?.closest?.('button, a[href], summary, [role="button"]')),
      onCurrentRow: target?.closest?.('[data-pick]')?.getAttribute('aria-current') === 'true',
      inZone: target === doc.body || target === doc.documentElement || Boolean(target?.closest?.('#id-body')),
    });
    if (!action) return;
    ev.preventDefault();
    actions[action]();
  };
  const flush = () => commit.flush();
  doc.addEventListener('keydown', onKey);
  win.addEventListener?.('pagehide', flush);
  const off = appData.store.subscribe((next, prev) => { if (next.snapshot !== prev.snapshot) updateWriting(); });

  pageEl.setAttribute('data-screen', 'ideas');
  await init();
  return {
    destroy: () => {
      alive = false;
      commit.flush(); // a drop still inside its 10 seconds is sent now: leaving the page keeps it
      off();
      doc.removeEventListener('keydown', onKey);
      win.removeEventListener?.('pagehide', flush);
    },
  };
}
