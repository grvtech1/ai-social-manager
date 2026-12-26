// What the app learned: how old a number is, in words. Pure. `now` is in milliseconds.
import { LEARN as L } from '../../strings/en.learned.js';

const DAY_MS = 86_400_000;

export const fill = (text, values) => Object.entries(values).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, () => String(v)), text);

/** Whole days since `at`, or null when there is no readable time. */
export function daysOld(at, now) {
  const t = Date.parse(at ?? '');
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY_MS)) : null;
}

export function ago(days) {
  if (days === null || days === undefined) return '';
  return days === 0 ? L.age.today : days === 1 ? L.age.one : fill(L.age.many, { n: days });
}

export const agoOf = (at, now) => ago(daysOld(at, now));

/** The youngest and oldest of several times, in words: { newest, oldest, same } or null when none can be read. */
export function ageRange(times, now) {
  const days = times.map((at) => daysOld(at, now)).filter((d) => d !== null);
  if (!days.length) return null;
  const newest = Math.min(...days);
  const oldest = Math.max(...days);
  return { newest: ago(newest), oldest: ago(oldest), same: newest === oldest };
}

export const dayText = (at) => (Number.isFinite(Date.parse(at ?? ''))
  ? new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
