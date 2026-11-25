// R4-V2 P6-CAL: the Automations route. render(pageEl, rest, params) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document (except the key listener and the dialog check, which are the page's keyboard).
// A switch changes at once and is sent; if the server refuses it goes back and the reason is said. J and K move between routines.
//
// The ONE line the merge captain puts in ROUTES in public/v2/core/routes.js (it replaces the legacy `automations` row):
//   { key: 'automations', nav: 'automations', title: S.titles.automations, match: named('automations'), kind: 'v2', load: () => import('../features/automations/automations.route.js') },
// and the one line in public/v2/css/v2.css (after the other features imports):
//   @import url('./features/automations.css') layer(features);
import { announce } from '../../core/a11y.js';
import { getAppData } from '../../core/store.js';
import { getJobs, lazyApi } from '../../core/jobs.js';
import { isTyping } from '../../core/keys.js';
import { toggleSwitch } from '../../ui/switch.js';
import { toast as pageToast } from '../../ui/pp-toast-region.js';
import { fmt } from '../../ui/button.js';
import { STRINGS as S } from '../../strings/en.js';
import { isLaptopHost } from '../../shared/laptop-host.js';
import * as M from './automations.model.js';
import { loadAutomations, forgetAutomations, applyToggle, resume, setStop, runNow } from './automations.api.js';
import { automationsHtml, loadingHtml, loadFailedHtml } from './automations.view.js';
import { failText } from '../../core/request.js';

const T = S.automations;
const DIALOG_OPEN = 'dialog[open], [role="dialog"][aria-modal="true"]';
const SW = 'au-sw-';
const PS = 'au-ps-';
const RUN = 'au-run-';
const PHONE = '(max-width: 63.99rem)'; // the width where the table becomes cards (automations.css)

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'automations', nav: 'automations', title: S.titles.automations, match: (p) => p.name === 'automations', kind: 'v2', load: () => import('./automations.route.js') });

/** deps (tests): api(method, path, body), appData, load, say(kind, text), toast, confirm(opts), now(), jobs (the poller), win, hostname. */
export async function render(pageEl, rest, params, deps = {}) {
  const call = deps.api ?? lazyApi;
  const appData = deps.appData ?? getAppData();
  const load = deps.load ?? loadAutomations;
  const say = deps.say ?? announce;
  const toast = deps.toast ?? pageToast;
  const now = deps.now ?? (() => Date.now());
  const confirmDialog = deps.confirm ?? (async (opts) => (await import('../../ui/confirm-dialog.js')).confirmDialog(opts));
  const doc = pageEl.ownerDocument;
  const win = deps.win ?? doc.defaultView ?? globalThis;
  // On the phone address Release, Resume and a paused part's switch are shown unavailable (the server refuses them there). No address (a test) is the laptop.
  const host = deps.hostname ?? win.location?.hostname;
  const laptop = host === undefined || isLaptopHost(host);

  let alive = true;
  let data = null;
  let model = null;
  let inflight = 0; // the newest load wins
  const chosen = new Map(); // fold id -> open (what he chose; a repaint keeps it)

  const build = () => M.buildAutomations({ settings: data.settings, ops: data.ops, jobs: data.jobs, videos: data.videos, now: now() });
  const routineOf = (id) => model.routines.find((r) => r.id === id);

  /** A PC opens every fold. A phone opens only the folds with a failure (everything else is one tap away) and keeps what he chose. */
  function openFolds() {
    const phone = win.matchMedia?.(PHONE)?.matches === true;
    return model.groups.filter((g) => (chosen.has(g.id) ? chosen.get(g.id) : !phone || g.summary.failed > 0)).map((g) => g.id);
  }

  function paint() {
    const held = pageEl.contains(doc.activeElement) ? doc.activeElement?.id : '';
    pageEl.innerHTML = String(automationsHtml(model, { jobsFailed: data.jobsFailed, openGroups: openFolds(), laptop }));
    if (held) pageEl.querySelector(`[id="${held}"]`)?.focus({ preventScroll: true });
  }
  function showError(text) {
    const el = pageEl.querySelector('#au-error');
    if (el) { el.textContent = text; el.hidden = false; }
    say('assertive', text);
  }
  const clearError = () => { const el = pageEl.querySelector('#au-error'); if (el) { el.textContent = ''; el.hidden = true; } };

  async function refresh() {
    const mine = ++inflight;
    try {
      const next = await load({ appData, api: call });
      if (!alive || mine !== inflight) return;
      data = next;
      model = build();
      paint();
    } catch (err) {
      if (!alive || err?.name === 'AbortError' || mine !== inflight) return;
      const what = failText(err, T.loadFailed);
      if (!model) pageEl.innerHTML = String(loadFailedHtml(what));
      say('assertive', what);
    }
  }

  /** The shell's pill and the Today page read the same settings: tell them, and read the shared data again. */
  async function changed() {
    forgetAutomations();
    win.dispatchEvent?.(new win.CustomEvent('app:settings-changed'));
    await Promise.allSettled([appData.load({ force: true }), refresh()]);
  }

  // ---------- the switches ----------
  async function flip(sw) {
    const wantOn = sw.getAttribute('aria-checked') !== 'true';
    const routine = sw.id.startsWith(SW) ? routineOf(sw.id.slice(SW.length)) : null;
    const component = sw.id.startsWith(PS) ? sw.id.slice(PS.length) : null;
    const change = routine ? M.togglePatch(routine, wantOn, { defaults: data.defaults }) : { kind: 'pause', component, paused: !wantOn };
    const name = routine ? routine.name : T.pauses[component]?.name ?? component;
    if (!change || (!routine && !component)) return;
    clearError();
    toggleSwitch(sw);
    sw.setAttribute('aria-busy', 'true');
    try {
      await applyToggle(call, change);
      say('polite', fmt(routine ? (wantOn ? T.toasts.on : T.toasts.off) : (wantOn ? T.toasts.pauseOn : T.toasts.pauseOff), { name }));
      await changed();
    } catch (err) {
      toggleSwitch(sw);
      sw.removeAttribute('aria-busy');
      showError(failText(err, fmt(T.toasts.toggleFailed, { name, why: err.message })));
    }
  }

  // ---------- the buttons ----------
  async function run(el) {
    const routine = routineOf(el.id.slice(RUN.length));
    if (!routine || routine.run.kind !== 'button') return;
    clearError();
    try {
      await runNow(call, routine.run.type);
      toast(fmt(T.toasts.started, { name: routine.name }));
      forgetAutomations();
      await refresh();
    } catch (err) { showError(failText(err, fmt(T.toasts.startFailed, { name: routine.name, why: err.message }))); }
  }

  async function doResume(component) {
    clearError();
    try { await resume(call, component); say('polite', T.toasts.resumed); await changed(); } catch (err) { showError(failText(err, fmt(T.toasts.resumeFailed, { why: err.message }))); }
  }

  async function stop(on) {
    clearError();
    if (on && !(await confirmDialog({ title: T.stop.confirmTitle, body: T.stop.confirmBody, confirmLabel: T.stop.confirm, cancelLabel: T.stop.cancel, danger: true }))) return;
    try { await setStop(call, on); say('polite', on ? T.toasts.stopped : T.toasts.released); await changed(); } catch (err) { showError(failText(err, fmt(T.toasts.stopFailed, { why: err.message }))); }
  }

  const actions = { run, 'resume-worker': () => doResume('worker'), 'resume-scheduler': () => doResume('scheduler'), stop: () => stop(true), release: () => stop(false), retry: () => refresh() };

  pageEl.addEventListener('click', async (ev) => {
    const fold = ev.target?.closest?.('summary.au-gsum')?.parentElement;
    if (fold?.dataset.group) { chosen.set(fold.dataset.group, !fold.open); return; } // the click is about to open or shut it
    const sw = ev.target?.closest?.('button.switch[role="switch"]');
    if (sw) { if (sw.getAttribute('aria-busy') !== 'true' && sw.getAttribute('aria-disabled') !== 'true') await flip(sw); return; } // an unavailable switch names its reason
    const el = ev.target?.closest?.('[data-action]');
    const act = actions[el?.getAttribute('data-action')];
    if (!act || el.getAttribute('aria-busy') === 'true') return;
    if (el.getAttribute('aria-disabled') === 'true') return; // the disabled guard says why
    ev.preventDefault();
    el.setAttribute('aria-busy', 'true');
    try { await act(el); } finally { el.removeAttribute?.('aria-busy'); }
  });

  // ---------- J and K ----------
  const onKey = (ev) => {
    if (ev.defaultPrevented || ev.isComposing || ev.repeat || !model) return;
    const key = M.automationsKey(ev, { singleKeys: doc.documentElement.dataset.singleKeys !== 'off', typing: isTyping(ev.target), dialogOpen: Boolean(doc.querySelector(DIALOG_OPEN)) });
    if (!key) return;
    ev.preventDefault();
    const current = ev.target?.closest?.('[data-routine]')?.dataset.routine ?? null;
    const next = M.stepRow(model.routines.map((r) => r.id), current, key.type === 'next' ? 1 : -1);
    const row = [...pageEl.querySelectorAll('[data-routine]')].find((tr) => tr.dataset.routine === next);
    const fold = row?.closest('details');
    if (fold && !fold.open) { fold.open = true; chosen.set(fold.dataset.group, true); } // a folded routine opens before it takes the focus
    row?.querySelector('th')?.focus({ preventScroll: false });
  };
  doc.addEventListener('keydown', onKey);

  // a job that starts or ends changes a last run: read again
  const offJobs = (deps.jobs ?? getJobs()).subscribe((event) => { if (event.type === 'change') { forgetAutomations(); refresh(); } });
  const offApp = appData.store.subscribe((next, prev) => { if (model && next.snapshot !== prev.snapshot) refresh(); });

  pageEl.setAttribute('data-screen', 'automations');
  pageEl.innerHTML = String(loadingHtml());
  await refresh();
  return { destroy: () => { alive = false; offJobs(); offApp(); doc.removeEventListener('keydown', onKey); } };
}
