// Results: "numbers that are due". Pure: which check-ins are asked about, in what order, which boxes a post gets, and the check of what was
// typed before anything is sent. The rows are GET /api/analytics/due (src/analytics/manual-numbers.js numbersDue).
import { STRINGS, fmt } from '../../strings/en.js';
import { PLATFORMS } from '../../../v2/features/stats/best-of.js';
import { numberOf } from './typed-number.js';

const T = STRINGS.results.due;
const MAX_VALUE = 1e10; // the server's own limit
/** The app's check-in ages in hours, used when the settings cannot be read. */
export const DEFAULT_AGES = Object.freeze([24, 72, 168]);
// The boxes of the row he types in; every other number the server takes for the platform is folded under "More numbers".
const ROW = Object.freeze({
  youtube: ['views', 'averageViewPercentage', 'likes', 'comments', 'shares'],
  instagram: ['views', 'avgWatchSeconds', 'likes', 'comments', 'shares', 'saved'],
  facebook: ['views', 'avgWatchSeconds', 'likes', 'comments', 'shares'],
});
const DECIMAL = new Set(['averageViewPercentage', 'averageViewDuration', 'avgWatchSeconds', 'stayedPct', 'skipRate']);
const PERCENT = new Set(['averageViewPercentage', 'stayedPct', 'skipRate']);

const usable = row => Boolean(row) && typeof row.postId === 'string' && PLATFORMS.includes(row.platform)
  && Array.isArray(row.fields) && Array.isArray(row.missing) && Number.parseInt(row.label, 10) > 0 && Number.isFinite(row.ageHours);

/**
 * One row per post, the one that has waited longest first. A post is asked only about the latest check-in that has opened by its age:
 * numbers read today are today's totals, so an older check-in typed with them would be wrong. Each row gets `hours`.
 */
export function dueQueue(rows, ages = DEFAULT_AGES) {
  const latest = new Map();
  for (const row of (Array.isArray(rows) ? rows : []).filter(usable)) {
    const hours = Number.parseInt(row.label, 10);
    if (ages.some(age => age > hours && row.ageHours >= age)) continue;
    if (!latest.has(row.postId) || latest.get(row.postId).hours < hours) latest.set(row.postId, { ...row, hours });
  }
  const waited = row => row.ageHours - row.hours;
  return [...latest.values()].sort((a, b) => waited(b) - waited(a) || String(a.title).localeCompare(String(b.title)));
}

export function readingWords(hours) {
  if (hours === 24) return T.afterDay;
  return hours % 24 === 0 ? fmt(T.afterDays, { n: hours / 24 }) : fmt(T.afterHours, { n: hours });
}

// A reading counts for its check-in up to this many times its age (the server's own window, src/analytics/collect.js pickSnapshot).
const IN_TIME = 1.35;

/** '' while a reading typed now still counts for this check-in; otherwise when it was read. */
export function lateWords({ hours, ageHours }) {
  if (ageHours <= hours * IN_TIME) return '';
  const days = Math.round(ageHours / 24);
  return days >= 2 ? fmt(T.readDays, { n: days }) : fmt(T.readHours, { n: Math.round(ageHours) });
}

/** { main, more }: the server's fields of this platform, each with `decimal`. */
export function boxesFor(item) {
  const all = item.fields.map(f => ({ ...f, decimal: DECIMAL.has(f.key) }));
  const row = ROW[item.platform] ?? [];
  return {
    main: row.map(key => all.find(f => f.key === key)).filter(Boolean),
    more: all.filter(f => !row.includes(f.key)),
  };
}

/** The labels of the numbers this check-in still waits for. */
export const waitsFor = item => item.missing.map(metric => item.fields.find(f => (f.metric ?? f.key) === metric)?.label ?? metric);

function errorOf(field, text) {
  const n = numberOf({ percent: PERCENT.has(field.key) }, text);
  if (n === null) return fmt(field.decimal ? T.badDecimal : T.badNumber, { label: field.label });
  if (n > (field.max ?? MAX_VALUE)) return field.max ? fmt(T.max, { label: field.label, max: field.max }) : fmt(T.badNumber, { label: field.label });
  return !field.decimal && !Number.isInteger(n) ? fmt(T.whole, { label: field.label }) : '';
}

/**
 * `raw`: { key: text } as typed. -> { errors: [{ key, message }], values } where values is what the numbers route reads, or null while there
 * is any error (nothing is half saved). An empty box is left out; a typed 0 is a number.
 */
export function readNumbers(item, raw = {}) {
  const typed = item.fields.map(f => ({ f: { ...f, decimal: DECIMAL.has(f.key) }, text: String(raw[f.key] ?? '').trim() })).filter(t => t.text !== '');
  if (!typed.length) return { errors: [{ key: 'form', message: T.blank }], values: null };
  const errors = typed.map(t => ({ key: t.f.key, message: errorOf(t.f, t.text) })).filter(e => e.message);
  if (errors.length) return { errors, values: null };
  return { errors, values: Object.fromEntries(typed.map(t => [t.f.key, numberOf({ percent: PERCENT.has(t.f.key) }, t.text)])) };
}
