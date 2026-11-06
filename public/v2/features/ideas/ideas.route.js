// R4-V2 P6-B3: the Ideas route. render(pageEl, rest, params) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document (except the key listener and the dialog check, which are the page's keyboard).
// The page is a triage: Start video (Enter) sends the open idea to writing, Later (L) moves it to the back, Drop (X) removes it with a real
// Undo (U): the server cannot un-drop, so a drop is held for 10 seconds and only then sent.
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
import { loadIdeas, startTopic, dropTopic, startOwn, runResearch, loadFactPack, writingOf } from './ideas.api.js';
import { pageHtml, writingHtml, headerHtml, loadFailedHtml, factsHtml } from './ideas.view.js';
import { openOwnSheet } from './ideas.own-sheet.js';

const T = S.ideas;
const DIALOG_OPEN = 'dialog[open], [role="dialog"][aria-modal="true"]';

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'ideas', nav: 'ideas', title: S.titles.ideas, match: (p) => p.name === 'ideas', kind: 'v2', load: () => import('./ideas.route.js') });

/** deps (tests): api(method, path, body), appData, load, say(kind, text), toast, openOwn, win, timers. */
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

  let alive = true;
  let q = M.createQueue([]);
  let writing = null;
  let workerPaused = false;
  let errorText = ''; // the last failure, kept on the page (a repaint must not hide it); live regions are for screen readers only
  const ownTopics = new Map(); // title -> topic id, so a retry of a failed start does not make the topic twice
  const view = () => M.queueView(q);

  // ---------- painting ----------
  function focusRow(id) {
    const row = [...pageEl.querySelectorAll('[data-pick]')].find((el) => el.dataset.pick === id);
    if (row) { row.focus({ preventScroll: true }); row.scrollIntoView?.({ block: 'nearest' }); } else pageEl.querySelector('h1')?.focus({ preventScroll: true });
  }
  function paint(focusId) {
    pageEl.innerHTML = String(pageHtml(view(), writing));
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

  // ---------- the moves ----------
  const select = (next) => { if (next === q) return; q = next; paint(q.cur); };

  const commit = M.createCommitWindow({
    timers,
    commit: async (p) => { p.toast?.dismiss(); await dropTopic(call, p.id); },
    onError: (err, p) => {
      if (!alive) return;
      q = M.restore(q, p.item, p.index);
      paint(p.item.id);
      showError(fmt(T.toasts.dropFailed, { why: err.message }));
    },
  });

  async function start() {
    const { q: after, item, index } = M.settle(q);
    if (!item) return;
    clearError();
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
      showError(fmt(T.toasts.startFailed, { why: err.message }));
    }
  }

  function drop() {
    const { q: after, item, index } = M.settle(q);
    if (!item) return;
    clearError();
    q = after;
    paint(q.cur);
    const staged = { id: item.id, item, index, toast: null }; // `toast` is filled in below so the window can close it when the 10 s end
    commit.stage(staged);
    staged.toast = toast(T.toasts.dropped, { announce: T.toasts.droppedAnnounce, undo: { label: T.toasts.undo, onUndo: undo } });
  }

  function undo() {
    const held = commit.undo();
    if (!held) return false;
    held.toast?.dismiss();
    q = M.restore(q, held.item, held.index);
    paint(held.item.id);
    toast(T.toasts.undone);
    return true;
  }

  function later() {
    if (view().left < 2) return;
    q = M.defer(q);
    paint(q.cur);
    toast(T.toasts.later);
  }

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
      showError(fmt(T.actions.researchFailed, { why: err.message }));
    }
  }

  async function init() {
    pageEl.innerHTML = `${headerHtml(null)}${loading({ shape: 'list' })}`;
    try {
      const data = await load({ appData });
      if (!alive) return;
      writing = data.writing;
      workerPaused = data.workerPaused;
      q = M.createQueue(data.ideas, { capped: data.capped });
      paint();
    } catch (err) {
      if (!alive || err?.name === 'AbortError') return;
      pageEl.innerHTML = String(loadFailedHtml(T.loadFailed));
      say('assertive', T.loadFailed);
    }
  }

  const actions = { start, drop, later, own, research, retry: init, undo, next: () => select(M.step(q, 1)), previous: () => select(M.step(q, -1)) };

  // ---------- events ----------
  pageEl.addEventListener('click', async (ev) => {
    const row = ev.target?.closest?.('[data-pick]');
    if (row) { select(M.pick(q, row.dataset.pick)); return; }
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
