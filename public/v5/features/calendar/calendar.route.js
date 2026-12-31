// App v5: Calendar (#/calendar?week=YYYY-MM-DD&day=YYYY-MM-DD). One week at a time over the shared v2 app data (the same videos Home and Videos count)
// and the plan slots of that week. A day opens below the week; a plan is edited, given a topic or made into a video in its own row; the plan
// buttons show which days they would change first. Nothing here posts, approves or cancels a post: a ready video is scheduled on Post.
// Browser only: the rules are in the *.model.js files.
import { onPictureError } from '../../ui/video-picture.js';
import { api } from '../../../v2/core/dom.js';
import { getAppData } from '../../../v2/core/store.js';
import { parseHash } from '../../../v2/core/route-parse.js';
import { html } from '../../core/html.js';
import { createRedraw } from '../../core/redraw.js';
import { fmt } from '../../strings/en.js';
import { CAL } from '../../strings/en.calendar.js';
import { loadSettings } from '../settings/settings.api.js';
import { readyId } from '../home/next.model.js';
import { addDays, addressOf, buildWeek, moveDay, rangeLine, todayIn, viewOfAddress, pageStartOf, takenDays } from './calendar.model.js';
import { loadPlan, perDayOf } from './calendar.api.js';
import { failedView, headView, loadingView, noteView, weekView } from './calendar.view.js';
import { dayView } from './day.view.js';
import { changeButtons, changePanel } from './change.view.js';
import { leaveGuard } from '../../../v2/core/leave-guard.js';
import { guardUnsaved } from '../record/leave.js';
import { listen } from './calendar.events.js';
import { askLeave, isDirty, mergeUi } from './draft.js';
import { freshVideosOf } from './fresh.js';
import { cancelForm, make, openEdit, openTopic, saveEdit, saveTopic } from './slot.actions.js';
import { closeChange, confirmChange, openChange } from './change.actions.js';

const PAGE = html`<div class="wrap cal-page"><div id="head-slot"></div><div id="state-slot"></div><div id="week-slot"></div><p class="sr" id="cal-say" role="status"></p><div id="cal-day-slot"></div><div id="plan-slot"></div></div>`;
const FRESH = Object.freeze({ editing: '', picking: '', topics: null, values: null, problems: null, busy: '', formSay: '', slotSay: null, asking: false });
const valuesOf = (form) => Object.fromEntries(['title', 'hook', 'date', 'status', 'notes'].map((name) => [name, form.elements[name].value]));
const KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);

export async function mount(view, route) {
  view.innerHTML = String(PAGE);
  const $ = (id) => view.querySelector(`#${id}`);
  const draw = Object.fromEntries(['head', 'state', 'week'].map((name) => [name, createRedraw($(`${name}-slot`), document)]));
  const drawDay = createRedraw($('cal-day-slot'), document);
  $('plan-slot').innerHTML = String(changeButtons(''));
  const drawPanel = createRedraw($('cal-change'), document);
  const appData = getAppData();

  let alive = true;
  let settings; // undefined while it loads, null when it could not be read
  let at = null; // { start, day }: the week on screen and the open day
  let focus = ''; // the day the arrow keys are on
  let plan = null; // the plan slots of the week, or null while they load
  let planFailed = false;
  let ui = Object.freeze({ ...FRESH, change: null });
  const asker = askLeave(); // the one "Leave without saving?" question; every change of `ui` goes through mergeUi so it is never left hanging
  let turn = 0; // the newest plan reading wins
  let lost = false; // the plan he was editing went away (moved, or changed elsewhere): its draft could not be kept

  const tz = () => settings?.publishing?.timezone;
  const time = () => settings?.publishing?.postTimes?.youtube ?? '';
  const manual = () => settings?.publishing?.mode === 'export_only';
  const videos = () => appData.store.get().snapshot?.videos ?? [];
  const today = () => todayIn(Date.now(), tz());
  const week = () => buildWeek({ videos: videos(), aside: appData.store.get().snapshot?.aside ?? [], plans: plan ?? [], now: Date.now(), tz: tz(), time: time(), start: at.start, readyId: readyId(videos()) });
  const say = (text) => { $('cal-say').textContent = text; };
  const focusKey = (key) => view.querySelector(`[data-focus="${key}"]`)?.focus();
  const focusFirst = (...ids) => document.getElementById(ids.find((id) => document.getElementById(id)))?.focus();
  const typing = () => $('cal-day-slot').contains(document.activeElement) && document.activeElement.matches('input, textarea, select');

  // ---- drawing ----
  function drawAll(fromState = false) {
    if (!alive) return;
    const { snapshot, status, error } = appData.store.get();
    if (settings === undefined || (!snapshot && status !== 'error')) { draw.state(String(loadingView())); return; }
    if (settings === null || !snapshot) { draw.state(String(failedView(settings === null ? CAL.settingsFailed : error ?? ''))); return; }
    if (!at) return;
    if (ui.editing && !ctx.item(ui.editing)) { ui = mergeUi(ui, FRESH, asker); lost = true; say(CAL.form.gone); } // not mine to keep: its row is gone
    const w = week();
    focus = focus && focus >= w.start && focus <= w.end ? focus : w.start;
    draw.head(String(headView({ range: w.range, isThisWeek: w.isThisWeek, taken: takenDays(w) })));
    draw.state(String(planFailed ? noteView(CAL.planUnread) : lost ? noteView(CAL.form.gone) : ''));
    draw.week(String(weekView(w, { focus, open: at.day })));
    drawDetail(w, fromState);
  }
  function drawDetail(w = week(), fromState = false) {
    if (!fromState && typing()) return; // a refresh of the videos never writes over what he is typing
    const day = at.day ? w.days.find((d) => d.date === at.day) : null;
    const had = $('cal-day-slot').contains(document.activeElement);
    drawDay(day ? String(dayView(day, ui, { manual: manual() })) : '');
    if (had && !$('cal-day-slot').contains(document.activeElement)) $('cal-day-h')?.focus();
  }
  function drawChange() {
    const open = ui.change?.mode ?? '';
    for (const btn of view.querySelectorAll('[data-act="fill"], [data-act="again"]')) btn.setAttribute('aria-expanded', btn.dataset.act === open ? 'true' : 'false');
    drawPanel(ui.change ? String(changePanel(ui.change)) : '');
  }
  function set(patch) {
    ui = mergeUi(ui, patch, asker);
    if (!settings || !at || !appData.store.get().snapshot) return;
    drawDetail(week(), true);
    drawChange();
  }

  // ---- reading ----
  async function readPlan() {
    const mine = ++turn;
    const w = at;
    try {
      const slots = await loadPlan(api, w.start, addDays(w.start, 6));
      if (!alive || mine !== turn) return true;
      plan = slots;
      planFailed = false;
    } catch {
      if (!alive || mine !== turn) return true;
      plan = [];
      planFailed = true;
    }
    drawAll();
    return !planFailed;
  }
  /** Reads the videos and the plan again; true when both could be read. It never throws: the caller already did what it came for. */
  async function reload() {
    try {
      const [, planOk] = await Promise.all([appData.load({ force: true }), readPlan()]);
      return planOk && appData.store.get().status !== 'error';
    } catch {
      return false;
    }
  }
  async function begin() {
    settings = undefined;
    drawAll();
    try {
      settings = (await loadSettings(api)).settings;
    } catch {
      settings = null;
    }
    if (!alive) return;
    if (settings) {
      at = viewOfAddress(route?.params, today());
      focus = at.day || at.start;
      readPlan();
    }
    drawAll();
  }

  // ---- moving: an edit he has typed but not saved is asked about first ----
  const dirty = () => Boolean(ui.editing) && isDirty(ctx.item(ui.editing), ui.values);
  /** true = go on (nothing typed, or he chose to lose it); false = stay and keep editing. */
  async function mayLeave() {
    if (!dirty()) return true;
    set({ asking: true });
    focusFirst('ask-keep');
    const yes = await asker.ask(ui.editing);
    set({ asking: false });
    if (!yes) focusFirst('f-title');
    return yes;
  }
  const write = () => history.replaceState(history.state, '', addressOf(at, today()));
  async function goTo(start, day = '', onDay = '') {
    if (!(await mayLeave()) || !alive) { write(); return; }
    at = Object.freeze({ start, day });
    focus = onDay || start;
    ui = mergeUi(ui, FRESH, asker);
    lost = false;
    plan = null;
    write();
    drawAll();
    if (onDay) view.querySelector(`[data-day="${onDay}"]`)?.focus();
    readPlan().then(() => say(fmt(CAL.week.shown, { range: rangeLine(start) })));
  }
  async function openDay(date) {
    if (!(await mayLeave()) || !alive) return;
    const same = at.day === date;
    at = Object.freeze({ ...at, day: same ? '' : date });
    focus = date;
    ui = mergeUi(ui, FRESH, asker);
    lost = false;
    write();
    drawAll();
    if (same) view.querySelector(`[data-day="${date}"]`)?.focus();
    else $('cal-day-h')?.focus();
  }
  const closeDay = () => { const date = at.day; if (date) openDay(date); };

  const ctx = Object.freeze({
    api, ui: () => ui, set, reload, say, videos, freshVideos: () => freshVideosOf(appData),
    item: (id) => week().days.flatMap((d) => d.plans).find((p) => p.id === id),
    facts: () => ({ now: Date.now(), tz: tz(), time: time(), perDay: perDayOf(settings) }),
  });

  // ---- presses ----
  async function onAct(button) {
    const id = button.dataset.slot;
    const act = button.dataset.act;
    if (act === 'leave-cancel') { asker.answer(false); return; }
    if (act === 'leave-go') { asker.answer(true); return; }
    if (['make', 'topic', 'edit'].includes(act) && ui.editing && ui.editing !== id && !(await mayLeave())) return; // another plan's button: his typing is not thrown away
    switch (act) {
      case 'make': await make(ctx, id); focusKey(`open:${id}`); break;
      case 'topic': await openTopic(ctx, id); focusFirst('t-pick', 't-h', 'cal-day-h'); break;
      case 'edit': openEdit(ctx, id); focusFirst('f-title'); break;
      case 'cancel': { const from = ui.picking === id ? 'topic' : 'edit'; cancelForm(ctx); focusKey(`${from}:${id}`); break; }
      case 'fill': case 'again': {
        if (ui.change?.phase === 'sending') break; // the plan is on its way
        if (ui.change?.mode === act) { closeChange(ctx); focusKey(`plan:${act}`); break; }
        await openChange(ctx, act);
        focusFirst('cal-change-h');
        break;
      }
      case 'cancel-change': { const mode = ui.change?.mode; closeChange(ctx); focusKey(`plan:${mode}`); break; }
      case 'confirm-change': await confirmChange(ctx); focusFirst('cal-change-h'); break;
      default:
    }
  }
  const onClick = (ev) => {
    if (!settings || !at) { if (ev.target.closest('[data-retry]')) begin(); return; }
    const t = ev.target;
    const day = t.closest('[data-day]');
    const go = t.closest('[data-go]')?.dataset.go;
    if (day) openDay(day.dataset.day);
    else if (go) goTo(go === 'now' ? today() : addDays(at.start, go === 'prev' ? -7 : 7));
    else if (t.closest('[data-close]')) closeDay();
    else if (t.closest('[data-retry]')) reload();
    else if (t.closest('[data-act]')) onAct(t.closest('[data-act]'));
  };
  const onSubmit = async (ev) => {
    const form = ev.target.closest('[data-form]');
    if (!form) return;
    ev.preventDefault();
    const id = form.dataset.slot;
    if (form.dataset.form === 'topic') { await saveTopic(ctx, id, form.elements.topic.value); focusKey(`topic:${id}`); return; }
    const saved = await saveEdit(ctx, id, valuesOf(form));
    if (saved) focusKey(`edit:${id}`);
    else document.querySelector('.cal-form [aria-invalid="true"]')?.focus();
  };
  const onInput = (ev) => { // what he types is kept as a draft (not drawn: the box he is typing in stays as it is)
    const form = ev.target.closest?.('[data-form="edit"]');
    if (form) ui = mergeUi(ui, { values: valuesOf(form) }, asker);
  };
  const onKeydown = (ev) => {
    const button = ev.target.closest?.('.cal-day');
    if (!button || !KEYS.has(ev.key) || ev.ctrlKey || ev.metaKey || ev.altKey || !at) return;
    const date = moveDay(button.dataset.day, ev.key, at.start);
    if (!date) return;
    ev.preventDefault();
    if (pageStartOf(date, today()) !== at.start) { goTo(pageStartOf(date, today()), '', date); return; }
    focus = date;
    for (const b of view.querySelectorAll('.cal-day')) b.setAttribute('tabindex', b.dataset.day === date ? '0' : '-1');
    view.querySelector(`[data-day="${date}"]`)?.focus();
  };
  const followAddress = () => {
    const to = parseHash(location.hash);
    if (to?.name !== 'calendar' || !settings || !at) return;
    const next = viewOfAddress(to.params, today());
    if (next.start === at.start && next.day === at.day) return;
    goTo(next.start, next.day, next.day);
  };
  // The view outlives this page: every listener is tied to the page's own controller, so leaving takes them all away.
  const control = new AbortController();
  listen(view, { error: onPictureError }, { signal: control.signal, alive: () => alive, capture: true }); // a picture that did not load
  listen(view, { click: onClick, submit: onSubmit, keydown: onKeydown, input: onInput }, { signal: control.signal, alive: () => alive });
  window.addEventListener('hashchange', followAddress, { signal: control.signal });
  const unguard = guardUnsaved({ register: leaveGuard.set, count: () => (dirty() ? 1 : 0), ask: mayLeave, win: window });
  const stopData = appData.store.subscribe(() => { if (alive) drawAll(); });
  const stopJobs = appData.start();

  view.removeAttribute('aria-busy');
  begin();
  return () => {
    alive = false;
    control.abort();
    asker.answer(false);
    turn += 1;
    unguard();
    stopData();
    stopJobs();
  };
}
