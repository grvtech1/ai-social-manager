// App v5 Calendar: one week at a time, on the wall clock of the settings time zone. The videos on the days come from the Home week model
// (buildStrip: the same status words, the same free-day rule); the plan slots of the 30-day plan are laid over them. Pure and immutable:
// no DOM, no network, no clock except `now`.
import { buildStrip } from '../home/week.model.js';
import { home } from '../../strings/en.home.js';
import { CAL } from '../../strings/en.calendar.js';
import { fmt } from '../../strings/en.js';
import { planItems } from './plan.model.js';
import { DAYS_ON_CALENDAR } from '../post/from-home.model.js';

const DAYS = 7;
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const MOVES = Object.freeze({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, PageUp: -DAYS, PageDown: DAYS });

const parts = (date) => String(date).split('-').map(Number);
const utc = (date) => { const [y, m, d] = parts(date); return new Date(Date.UTC(y, m - 1, d)); };

/** True for a real calendar day written YYYY-MM-DD. */
export function isDay(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text ?? ''))) return false;
  return utc(text).toISOString().startsWith(text);
}

export const addDays = (date, n) => { const [y, m, d] = parts(date); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
/** The first day of the seven that hold `date`: the pages of seven days are counted from today, so this week begins with today. */
export const pageStartOf = (date, today) => addDays(today, Math.floor((utc(date) - utc(today)) / 86_400_000 / DAYS) * DAYS);

/** The wall-clock day of `now` in `tz`. */
export const todayIn = (now, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));

const long = (date, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(utc(date));
/** 'Friday, 25 December' */
export const longDay = (date) => `${long(date, { weekday: 'long' })}, ${long(date, { day: 'numeric', month: 'long' })}`;

/** '21 – 27 Dec' or '28 Dec – 3 Jan'. */
export function rangeLine(start) {
  const [, m1, d1] = parts(start);
  const [, m2, d2] = parts(addDays(start, DAYS - 1));
  return m1 === m2 ? `${d1} – ${d2} ${MONTHS[m2 - 1]}` : `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]}`;
}

/** { start, day } of an address (#/calendar?week=…&day=…): a bad or missing value falls back to the week of `today`; a day outside the week is dropped. */
export function viewOfAddress(params, today) {
  const day = isDay(params?.day) ? params.day : '';
  const week = pageStartOf(isDay(params?.week) ? params.week : day || today, today);
  return Object.freeze({ start: week, day: day && pageStartOf(day, today) === week ? day : '' });
}

/** The address of a view: the plain page for this week, else with the week, and the day when one is open. */
export function addressOf({ start, day = '' }, today) {
  const query = [start === today ? '' : `week=${start}`, day ? `day=${day}` : ''].filter(Boolean).join('&');
  return `#/calendar${query ? `?${query}` : ''}`;
}

/** The sentence a screen reader hears on a day button. */
export function dayName(day) {
  const W = home.week;
  const bits = [
    day.entries.map((e) => fmt(CAL.heard.video, { status: W.kind[e.kind], time: e.time, title: e.title })),
    day.plans.filter((p) => p.open).map((p) => fmt(CAL.heard.plan, { status: CAL.plan.status[p.status], title: p.title })),
    day.free && !day.plans.some((p) => p.open) ? [fmt(CAL.heard.free, { time: day.free.time })] : [],
  ].flat();
  const first = `${longDay(day.date)}${day.isToday ? `, ${W.today.toLowerCase()}` : ''}`;
  return bits.length ? `${first}. ${bits.join('. ')}.` : `${first}. ${W.past}.`;
}

/**
 * buildWeek({ videos, aside, plans, now, tz, time, start, readyId }) -> { start, end, range, isThisWeek, days }.
 * Each day is a Home strip day plus: plans (the plan slots of the day, open ones first), name (what a screen reader hears), scheduleId (the
 * ready video a free day offers, or '').
 */
export function buildWeek({ videos = [], aside = [], plans = [], now, tz, time = '', start, readyId = '' }) {
  const strip = buildStrip({ videos, now, tz, time, from: start, days: DAYS });
  const shown = new Set(strip.flatMap((d) => d.entries.map((e) => e.id)));
  const items = planItems(plans, [...videos, ...aside], shown); // a planned video he set aside is opened, not "being made"
  const today = todayIn(now, tz);
  const lastDay = addDays(today, DAYS_ON_CALENDAR - 1); // the last day Post takes
  const days = strip.map((d) => {
    const free = d.date < today ? null : d.free; // a day that has passed is never free, even when his usual time is not known
    const reach = free && d.date <= lastDay;
    const day = { ...d, free, gone: d.date < today, plans: Object.freeze(items.filter((p) => p.date === d.date)), scheduleId: reach ? readyId : '', tooFar: Boolean(free) && !reach };
    return Object.freeze({ ...day, name: dayName(day) });
  });
  return Object.freeze({ start, end: addDays(start, DAYS - 1), range: rangeLine(start), isThisWeek: start === today, days: Object.freeze(days) });
}

/** How many of the shown days have a video or a planned one. */
export const takenDays = (week) => week.days.filter((d) => d.entries.length || d.plans.some((p) => p.open)).length;

/** The day a key moves to, or null when the key is not a movement. */
export function moveDay(date, key, start) {
  if (key === 'Home') return start;
  if (key === 'End') return addDays(start, DAYS - 1);
  return key in MOVES ? addDays(date, MOVES[key]) : null;
}
