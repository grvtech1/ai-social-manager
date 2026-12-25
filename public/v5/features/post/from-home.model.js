// App v5 Post: the free day he pressed on Home (#/post/<id>?day=2026-12-25). Pure: no DOM, no network.
import { fmt } from '../../strings/en.js';
import { postExtra } from '../../strings/en.post-extra.js';

const part = (at, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(at);
const longDay = (at) => `${part(at, { weekday: 'long' })}, ${part(at, { day: 'numeric', month: 'long' })}`; // 'Friday, 25 December'

/** A real calendar day as UTC midnight, or null. */
function dayOf(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text ?? ''))) return null;
  const at = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text) ? at : null;
}

const DAYS_ON_HOME = 7; // the week strip: today and the six days after it
/** A day pressed on the Calendar (?from=calendar) may be today or any of the 89 days after it: Post takes no day beyond that. */
export const DAYS_ON_CALENDAR = 90;

const todayIn = (tz, now) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** What "Pick a time" starts with: { date, time } (that day at his usual time), or null when the address carries no day Home (or, from the Calendar, the Calendar) offers. */
export function pickedFromHome(day, usualTime, { tz, now, from = '' }) {
  const at = dayOf(day);
  if (!at) return null;
  const ahead = (at - dayOf(todayIn(tz, now))) / 86_400_000;
  return ahead >= 0 && ahead < (from === 'calendar' ? DAYS_ON_CALENDAR : DAYS_ON_HOME) ? Object.freeze({ date: day, time: usualTime }) : null;
}

/** The line that says which day came from Home; '' once he chose another day, or another way to post. */
export const homeDayNote = ({ day = '', choice, picked, from = '' }) => (day && choice === 'pick' && picked?.date === day ? fmt(from === 'calendar' ? postExtra.fromCalendar : postExtra.fromHome, { day: longDay(dayOf(day)) }) : '');
