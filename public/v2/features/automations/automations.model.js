// R4-V2 P6-CAL: the Automations model. Pure and immutable: no DOM, no network, no clock except where `now` is a parameter.
// It turns the settings, the pauses (GET /api/settings), the recent jobs (GET /api/jobs) and the shared videos into the rows of the routines table:
// what each routine does in plain English, when it runs, its last result, its next run, and a switch ONLY where the app has a real one
// (a setting, or the publishing pause). A routine with no switch says "Always on"; the daily-routines pause below the table stops it.
import { slotText } from '../../../js/publish-spacing.js';
import { plainError } from '../../../js/plain-errors.js';
import { whereToFix } from '../../shared/where-to-fix.js';
import { STRINGS } from '../../strings/en.js';
import { localParts, addDays, weekdayOf, timeText, DEFAULT_TZ } from '../calendar/calendar.model.js';
import { DEFS, GROUPS, RUNNABLE } from './automations.defs.js';
import { fieldHref } from '../../features/settings/settings-index.js';

// Routine IDs whose schedule is driven by a user-editable time field → "Change time" deep link.
const TIME_FIELD = Object.freeze({ research: 'research.dailyTime', backup: 'backup.dailyTime', report: 'analytics.weeklyReportTime', bundle: 'export.weeklyBundleTime' });

export { RUNNABLE };
const T = STRINGS.automations;
export const ROUTINE_IDS = Object.freeze(DEFS.map((d) => d.id));
const PAUSE_ORDER = Object.freeze(['worker', 'scheduler', 'paidGeneration', 'publishing']);
const OPEN_POST = new Set(['pending', 'scheduled', 'scheduled_remote', 'uploading']);
const WHY_MAX = 140;

const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const ms = (iso) => Date.parse(iso ?? '');
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; };
const atPath = (obj, path) => path.reduce((o, k) => (o == null ? undefined : o[k]), obj);
const nest = (path, value) => path.reduceRight((inner, key) => ({ [key]: inner }), value);

// ---------- when ----------
const whenOf = (schedule) => {
  const W = T.when;
  if (schedule.kind === 'daily') return schedule.times.length === 1 ? fmt(W.daily, { time: timeText(schedule.times[0]) }) : fmt(W.dailyTwo, { a: timeText(schedule.times[0]), b: timeText(schedule.times[1]) });
  if (schedule.kind === 'weekly') return fmt(W.weekly, { day: T.days[schedule.day] ?? schedule.day, time: timeText(schedule.time) });
  if (schedule.kind === 'poll') return fmt(W.every, { n: schedule.minutes });
  return W.atSlot;
};

// ---------- next ----------
const text = (dt, now, tz) => cap(slotText(dt, { now, tz }));

function nextDaily(times, now, tz) {
  const here = localParts(now, tz);
  const sorted = [...times].sort();
  const later = sorted.find((t) => t > here.time);
  return later ? { date: here.date, time: later } : { date: addDays(here.date, 1), time: sorted[0] };
}

function nextWeekly({ day, time }, now, tz) {
  const here = localParts(now, tz);
  for (let i = 0; i <= 7; i += 1) {
    const date = addDays(here.date, i);
    if (weekdayOf(date) === day && (i > 0 || time > here.time)) return { date, time };
  }
  return null;
}

function nextUpload(videos, now, tz) {
  const times = videos.flatMap((v) => v.posts.filter((p) => OPEN_POST.has(p.state)).map((p) => ms(p.scheduledAt))).filter((t) => Number.isFinite(t) && t >= now);
  return times.length ? { kind: 'time', text: text(localParts(Math.min(...times), tz), now, tz) } : { kind: 'none', text: T.next.nothing };
}

function nextTime(schedule, { now, tz, videos }) {
  if (schedule.kind === 'slot') return nextUpload(videos, now, tz);
  if (schedule.kind === 'poll') return { kind: 'time', text: fmt(T.next.within, { n: schedule.minutes }) };
  const dt = schedule.kind === 'daily' ? nextDaily(schedule.times, now, tz) : nextWeekly(schedule, now, tz);
  return dt ? { kind: 'time', text: text(dt, now, tz) } : { kind: 'none', text: T.next.nothing };
}

/** off wins; then an emergency stop (publishing only); then a paused worker (everything waits); then a paused scheduler (its routines wait). */
function nextOf(def, control, ops, ctx) {
  if (control.on === false) return { kind: 'off', text: T.next.off };
  if (def.id === 'publish' && ops.emergencyStop) return { kind: 'stopped', text: T.next.stopped };
  if (ops.paused.worker || (def.scheduler !== false && ops.paused.scheduler)) return { kind: 'waits', text: T.next.waits };
  return nextTime(def.schedule(ctx.settings), ctx);
}

// ---------- last run ----------
const whyOf = (error) => (plainError(error)?.what ?? whereToFix(String(error ?? '')).text.trim().slice(0, WHY_MAX)) || T.result.fail;

function lastOf(def, jobs, { now, tz }) {
  const mine = jobs.filter((j) => def.types.includes(j.type)).sort((a, b) => ms(b.updated_at) - ms(a.updated_at));
  const j = mine[0];
  if (!j) return { result: 'none', text: T.last.none };
  const when = text(localParts(ms(j.updated_at), tz), now, tz);
  switch (j.status) {
    case 'succeeded': return { result: 'done', text: when };
    case 'failed': return { result: 'fail', text: fmt(T.last.failedWith, { when, why: whyOf(j.last_error) }) };
    case 'running': return { result: 'wait', text: T.last.running };
    case 'queued': return { result: 'wait', text: T.last.queued };
    case 'paused': return { result: 'wait', text: T.last.paused };
    case 'cancelled': return { result: 'none', text: T.last.cancelled };
    default: return { result: 'none', text: T.last.none };
  }
}

// ---------- the switch and Run now ----------
function controlOf(def, settings, ops) {
  const c = def.control;
  if (!c) return { kind: 'always', on: true };
  if (c.source === 'pause') return { kind: 'switch', on: !ops.paused[c.component], source: 'pause', component: c.component };
  const value = atPath(settings, c.path);
  return { kind: 'switch', on: c.count ? Number(value) > 0 : Boolean(value), source: 'setting', path: c.path, ...(c.count ? { count: c.count } : {}) };
}

function runOf(def, ops) {
  if (def.id === 'publish') return { kind: 'link', href: '#/calendar' };
  if (!def.run) return { kind: 'none' };
  return ops.paused.worker ? { kind: 'button', allowed: false, reason: T.run.pausedWhy, type: def.run } : { kind: 'button', allowed: true, reason: '', type: def.run };
}

/**
 * buildAutomations({ settings, ops, jobs, videos, now, tz }) -> frozen { routines, summary, pauses, stopped }.
 * ops = { emergencyStop, paused: { worker, scheduler, paidGeneration, publishing } } (GET /api/settings .ops).
 */
export function buildAutomations({ settings, ops, jobs = [], videos = [], now = Date.now(), tz } = {}) {
  const zone = tz ?? settings?.publishing?.timezone ?? DEFAULT_TZ;
  const ctx = { settings, now, tz: zone, videos };
  const routines = DEFS.map((def) => {
    const control = controlOf(def, settings, ops);
    const words = T.routine[def.id];
    const timePath = TIME_FIELD[def.id] ?? null;
    const timeHref = timePath ? fieldHref(timePath) : null;
    return { id: def.id, name: words.name, what: words.what, when: whenOf(def.schedule(settings)), last: lastOf(def, jobs, ctx), next: nextOf(def, control, ops, ctx), control, run: runOf(def, ops), ...(timeHref ? { timeHref } : {}) };
  });
  const paused = ['worker', 'scheduler'].filter((k) => ops.paused[k]);
  const summary = { on: routines.filter((r) => r.control.on).length, total: routines.length, failed: routines.filter((r) => r.control.on && r.last.result === 'fail').length, paused };
  const pauses = PAUSE_ORDER.map((component) => ({ component, on: !ops.paused[component] }));
  const groups = GROUPS.map((g) => {
    const mine = routines.filter((r) => g.ids.includes(r.id));
    return { id: g.id, ids: [...g.ids], summary: { total: mine.length, failed: mine.filter((r) => r.control.on && r.last.result === 'fail').length, off: mine.filter((r) => !r.control.on).length } };
  });
  return deepFreeze({ routines, groups, summary, pauses, stopped: Boolean(ops.emergencyStop) });
}

/** "12 of 13 routines on · 2 failed on their last run · background work is paused" */
export function summaryText(summary) {
  const S = T.summary;
  const both = summary.paused.includes('worker') && summary.paused.includes('scheduler');
  const state = both ? S.paused.both : summary.paused.length ? S.paused[summary.paused[0]] : S.running;
  return [fmt(S.counts, summary), summary.failed ? fmt(S.failed, { n: summary.failed }) : '', state].filter(Boolean).join(' · ');
}

/** "4 routines · 2 failed · 1 off": what a folded group says about itself. */
export function groupText(summary) {
  const G = T.group;
  const n = summary.total;
  return [fmt(G.count[n === 1 ? 'one' : 'other'], { n }), summary.failed ? fmt(G.failed, { n: summary.failed }) : '', summary.off ? fmt(G.off, { n: summary.off }) : ''].filter(Boolean).join(' · ');
}

/** What a switch sends when he turns it to `wantOn`: { kind: 'settings', patch } | { kind: 'pause', component, paused } | null (no switch). */
export function togglePatch(routine, wantOn, { defaults = {} } = {}) {
  const c = routine.control;
  if (c.kind !== 'switch') return null;
  if (c.source === 'pause') return { kind: 'pause', component: c.component, paused: !wantOn };
  const usual = Number(atPath(defaults, c.path));
  const value = c.count ? (wantOn ? (usual > 0 ? usual : c.count) : 0) : Boolean(wantOn);
  return { kind: 'settings', patch: nest(c.path, value) };
}

// ---------- keyboard ----------
/** J (next) and K (previous) between routines. Single keys: off when the setting is off, while typing, or with a dialog open. */
export function automationsKey(ev, { singleKeys = true, typing = false, dialogOpen = false } = {}) {
  if (!singleKeys || typing || dialogOpen || ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  const k = String(ev.key).toLowerCase();
  if (k === 'j') return { type: 'next' };
  if (k === 'k') return { type: 'previous' };
  return null;
}

/** One row on, stopping at the ends; with nothing selected both start at the first row. */
export function stepRow(ids, current, dir) {
  if (!ids.length) return null;
  const at = ids.indexOf(current);
  if (at < 0) return ids[0];
  return ids[Math.max(0, Math.min(ids.length - 1, at + (dir < 0 ? -1 : 1)))];
}
