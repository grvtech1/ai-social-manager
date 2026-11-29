// R4-V2 P6-CAL: the Calendar route. render(pageEl, rest, params) -> { destroy }. The router hands a v2 page a DETACHED container (R4-V2 F2):
// everything here looks nodes up on pageEl, never on the document (except the key listener and the dialog check, which are the page's keyboard).
// The week is a row of 7 day buttons: the arrow keys move between days (Page Up and Page Down change the week, Home and End go to its ends,
// T goes to today), Enter opens the day: its video, the Schedule sheet on the free slot, or the planned video. N (new video) is the global key.
//
// The ONE line the merge captain puts in ROUTES in public/v2/core/routes.js (it replaces the legacy `calendar` row):
//   { key: 'calendar', nav: 'calendar', title: S.titles.calendar, match: named('calendar'), kind: 'v2', load: () => import('../features/calendar/calendar.route.js') },
// and the one line in public/v2/css/v2.css (after the other features imports):
//   @import url('./features/calendar.css') layer(features);
// Keys: the key sheet rows for the week keys are not in core/keys.js (the page owns them); the captain may add them.
import { announce } from '../../core/a11y.js';
import { getAppData } from '../../core/store.js';
import { invalidate } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { isTyping } from '../../core/keys.js';
import { toast as pageToast } from '../../ui/pp-toast-region.js';
import { fmt } from '../../ui/button.js';
import { STRINGS as S } from '../../strings/en.js';
import * as M from './calendar.model.js';
import { loadCalendar, readSettings, fillPlan, makeFromSlot, loadPublishData, publishInput, loadTopics, pickTopic as setTopic, saveSlot } from './calendar.api.js';
import { calendarHtml, loadingHtml, loadFailedHtml } from './calendar.view.js';
import { failText } from '../../core/request.js';

const T = S.calendar;
const DIALOG_OPEN = 'dialog[open], [role="dialog"][aria-modal="true"]';

/** The row as data (the captain's line above is the same row with the load path of routes.js). */
export const ROUTE_ROW = Object.freeze({ key: 'calendar', nav: 'calendar', title: S.titles.calendar, match: (p) => p.name === 'calendar', kind: 'v2', load: () => import('./calendar.route.js') });

/** deps (tests): api(method, path, body), appData, load, settings, say(kind, text), toast, go(hash), now(), confirm(opts), importSheet(), win. */
export async function render(pageEl, rest, params, deps = {}) {
  const call = deps.api ?? lazyApi;
  const appData = deps.appData ?? getAppData();
  const load = deps.load ?? loadCalendar;
  const say = deps.say ?? announce;
  const toast = deps.toast ?? pageToast;
  const now = deps.now ?? (() => Date.now());
  const go = deps.go ?? ((hash) => { globalThis.location.hash = hash; });
  const confirmDialog = deps.confirm ?? (async (opts) => (await import('../../ui/confirm-dialog.js')).confirmDialog(opts));
  const importSheet = deps.importSheet ?? (() => import('../../shared/publish-sheet.js'));
  const importSheets = deps.importSheets ?? (() => import('./calendar.sheets.js'));
  const doc = pageEl.ownerDocument;

  let alive = true;
  let data = null;
  let weekStart = null;
  let focusDate = null;
  let showAll = false; // phone: the rest of the week (CSS shows all seven days on a PC)
  let inflight = 0; // the newest load wins: a slow week never paints over a newer one

  const cfg = await (deps.settings === undefined ? readSettings() : Promise.resolve(deps.settings)).catch(() => null);
  const zone = cfg?.publishing?.timezone ?? M.DEFAULT_TZ;
  const usual = cfg?.publishing?.postTimes?.youtube ?? M.DEFAULT_TIME;
  const today = () => M.todayOf(now(), zone);
  weekStart = M.weekStartOf(today());
  focusDate = today();

  const uiState = () => ({ tz: data?.tz ?? zone, time: data?.time ?? usual, focusDate, isThisWeek: weekStart === M.weekStartOf(today()), planFailed: Boolean(data?.planFailed), showAll, settings: cfg });
  const week = () => M.buildWeek({ videos: data.videos, plan: data.plan, now: now(), tz: data.tz, time: data.time, weekStart, ready: M.oldestReady(data.videos) });

  function focusDay(date) {
    const el = [...pageEl.querySelectorAll('[data-day]')].find((b) => b.dataset.day === date);
    if (el) el.focus({ preventScroll: true });
    return el;
  }
  function paint(focus) {
    if (focus && week().days.find((d) => d.date === focusDate)?.later) showAll = true; // keys never land on a hidden day
    const held = pageEl.contains(doc.activeElement) ? doc.activeElement?.dataset?.day : null; // a repaint must not drop the key focus
    pageEl.innerHTML = String(calendarHtml(week(), uiState()));
    if (focus) focusDay(focusDate);
    else if (held) focusDay(held);
  }
  function showError(text) {
    const el = pageEl.querySelector('#cal-error');
    if (el) { el.textContent = text; el.hidden = false; }
    say('assertive', text);
  }
  const clearError = () => { const el = pageEl.querySelector('#cal-error'); if (el) { el.textContent = ''; el.hidden = true; } };

  async function refresh({ focus = false, sayWeek = false } = {}) {
    const mine = ++inflight;
    try {
      const next = await load({ appData, api: call, settings: cfg, weekStart });
      if (!alive || mine !== inflight) return;
      data = next;
      if (M.weekStartOf(focusDate) !== weekStart) focusDate = weekStart <= today() && today() <= M.addDays(weekStart, 6) ? today() : weekStart;
      paint(focus);
      if (sayWeek) say('polite', fmt(T.announce.week, { range: M.rangeText(weekStart) }));
    } catch (err) {
      if (!alive || err?.name === 'AbortError' || mine !== inflight) return;
      const what = failText(err, T.loadFailed);
      if (!data) pageEl.innerHTML = String(loadFailedHtml(what, uiState()));
      say('assertive', what);
    }
  }

  // ---------- moving ----------
  function goToDate(date) {
    focusDate = date;
    const start = M.weekStartOf(date);
    if (start === weekStart) {
      if (!showAll && week().days.find((d) => d.date === date)?.later) { showAll = true; paint(true); return Promise.resolve(); }
      pageEl.querySelectorAll('[data-day]').forEach((b) => b.setAttribute('tabindex', b.dataset.day === date ? '0' : '-1'));
      focusDay(date);
      return Promise.resolve();
    }
    weekStart = start;
    showAll = false;
    return refresh({ focus: true, sayWeek: true });
  }
  const stepWeek = (n) => goToDate(M.addDays(focusDate, 7 * n));

  // ---------- the actions ----------
  async function openDay(date) {
    focusDate = date;
    const day = week().days.find((d) => d.date === date);
    const act = day ? M.dayAction(day) : { type: 'none' };
    if (act.type === 'open') { say('polite', T.announce.opening); go(act.href); } else if (act.type === 'schedule') await schedule(act.videoId);
    else say('polite', fmt(T.announce.nothing, { day: fmt(T.day.label, { weekday: day?.weekday ?? '', date: day?.label ?? '' }) }));
  }

  async function schedule(videoId) {
    const video = data.videos.find((v) => v.id === videoId);
    if (!video) return;
    clearError();
    let sheet;
    try {
      const [{ openPublish }, pub] = await Promise.all([importSheet(), loadPublishData(call, videoId)]);
      sheet = openPublish({ ...publishInput(video, { ...pub, settings: data.settings }), requireApproval: true });
    } catch (err) { showError(fmt(T.toasts.sheetFailed, { why: err.message })); return; }
    const result = await sheet.closed;
    if (!result || !alive) return;
    say('polite', result.mode === 'now' ? T.toasts.published : T.toasts.scheduled);
    await appData.load({ force: true });
    await refresh({ focus: true });
  }

  async function make(slotId) {
    clearError();
    try {
      const made = await makeFromSlot(call, slotId);
      toast(T.toasts.made);
      go(`#/videos/${encodeURIComponent(made.item.id)}`);
    } catch (err) { showError(failText(err, fmt(T.toasts.makeFailed, { why: err.message }))); }
  }

  async function plan(overwrite) {
    clearError();
    if (overwrite && !(await confirmDialog({ title: T.plan.confirmTitle, body: T.plan.confirmBody, confirmLabel: T.plan.confirm, cancelLabel: T.plan.cancel }))) return;
    try {
      const r = await fillPlan(call, { overwrite });
      invalidate(['calendar:plan', weekStart]);
      toast(fmt(T.toasts.planned, { n: r.created, start: r.start, end: r.end }));
      await refresh({ focus: false });
    } catch (err) { showError(failText(err, fmt(T.toasts.planFailed, { why: err.message }))); }
  }

  // ---------- the rest of the week, Pick topic, Edit slot ----------
  function more() {
    showAll = !showAll;
    paint(false);
    pageEl.querySelector('[data-action="more"]')?.focus({ preventScroll: true });
  }

  const planItem = (slotId) => week().days.flatMap((d) => d.items).find((i) => i.kind === 'plan' && i.slotId === slotId);
  /** The focus goes back to the button he used. If it is gone (Edit set the slot Done or Skipped, or moved it to another week) the day he was working on takes it, never the page body. */
  function backTo(slotId, action, date) {
    const button = [...pageEl.querySelectorAll('[data-slot]')].find((b) => b.dataset.slot === slotId && b.dataset.action === action);
    if (button) { button.focus({ preventScroll: true }); return; }
    focusDate = date;
    (focusDay(focusDate) ?? pageEl.querySelector('[data-day]'))?.focus({ preventScroll: true });
  }
  async function changed(text, slotId, action, date) {
    invalidate(['calendar:plan', weekStart]);
    toast(text);
    say('polite', text);
    await refresh({ focus: false });
    backTo(slotId, action, date);
  }

  async function pick(el) {
    const slot = planItem(el.dataset.slot);
    if (!slot) return;
    clearError();
    let topics;
    try { topics = await loadTopics(call); } catch (err) { showError(fmt(T.sheets.pick.loadFailed, { why: err.message })); return; }
    const { openPickTopic } = await importSheets();
    const result = await openPickTopic({ slot, topics, save: (topicId) => setTopic(call, slot.slotId, topicId), say, doc, opener: el }).closed;
    if (result?.ok && alive) await changed(T.sheets.pick.done, slot.slotId, 'pick', slot.date);
  }

  async function edit(el) {
    const slot = planItem(el.dataset.slot);
    if (!slot) return;
    clearError();
    const day = week().days.find((d) => d.date === slot.date);
    const { openEditSlot } = await importSheets();
    const result = await openEditSlot({ slot, dateLabel: fmt(T.day.label, { weekday: day?.weekday ?? '', date: day?.label ?? slot.date }), save: (patch) => saveSlot(call, slot.slotId, patch), say, doc, opener: el }).closed;
    if (result?.ok && alive) await changed(T.sheets.edit.done, slot.slotId, 'edit', slot.date);
  }

  const actions = {
    more, pick, edit,
    prev: () => stepWeek(-1), next: () => stepWeek(1), thisweek: () => goToDate(today()),
    schedule: (el) => schedule(el.dataset.vid), make: (el) => make(el.dataset.slot), fill: () => plan(false), replan: () => plan(true),
    retry: () => refresh({ focus: true }),
  };

  // ---------- events ----------
  pageEl.addEventListener('click', async (ev) => {
    const dayBtn = ev.target?.closest?.('[data-day]');
    if (dayBtn) { await openDay(dayBtn.dataset.day); return; }
    const el = ev.target?.closest?.('[data-action]');
    const run = actions[el?.getAttribute('data-action')];
    if (!run || el.getAttribute('aria-busy') === 'true') return;
    ev.preventDefault();
    el.setAttribute('aria-busy', 'true');
    try { await run(el); } finally { el.removeAttribute?.('aria-busy'); }
  });

  const onKey = (ev) => {
    if (ev.defaultPrevented || ev.isComposing) return;
    const target = ev.target;
    const key = M.calendarKey(ev, {
      singleKeys: doc.documentElement.dataset.singleKeys !== 'off',
      typing: isTyping(target), dialogOpen: Boolean(doc.querySelector(DIALOG_OPEN)), onDay: Boolean(target?.closest?.('[data-day]')),
    });
    if (!key || !data) return;
    ev.preventDefault();
    if (key.type === 'today') goToDate(today());
    else goToDate(M.moveDay(M.focusedDate(target, focusDate), key.key));
  };
  doc.addEventListener('keydown', onKey);
  const off = appData.store.subscribe((next, prev) => { if (data && next.snapshot !== prev.snapshot) refresh({ focus: false }); });

  pageEl.setAttribute('data-screen', 'calendar');
  pageEl.innerHTML = String(loadingHtml(uiState()));
  await refresh();
  return { destroy: () => { alive = false; off(); doc.removeEventListener('keydown', onKey); } };
}
