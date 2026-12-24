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

/** What "Pick a time" starts with: { date, time } (that day at his usual time), or null when the address carries no real day. */
export const pickedFromHome = (day, usualTime) => (dayOf(day) ? Object.freeze({ date: day, time: usualTime }) : null);

/** The line that says which day came from Home; '' once he chose another day, or another way to post. */
export const homeDayNote = ({ day = '', choice, picked }) => (day && choice === 'pick' && picked?.date === day ? fmt(postExtra.fromHome, { day: longDay(dayOf(day)) }) : '');
