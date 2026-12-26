// UI3 "Before the voice is made", point 4: how the app says what AI clips take of his Kaggle week. One place, because Make (where he chooses them)
// and the picture plan (where his yes starts them) must say the same. Pure.
import { CLIPS } from '../strings/en.plan-watch.js';

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

/** 34 -> "34 min"; from two hours on "27 hours", to the half hour. */
export function kaggleTime(minutes) {
  const n = Math.max(0, Math.round(Number(minutes) || 0));
  return n < 120 ? `${n} min` : `${Math.round(n / 30) / 2} hours`;
}

/** What new work may still use of the week, or that the app does not know. */
export const leftWords = (left) => (!Number.isFinite(left) ? CLIPS.leftUnknown : left <= 0 ? CLIPS.used : fill(CLIPS.left, { left: kaggleTime(left) }));

/** The clips his yes starts: "That is about 34 min. You have about 27 hours left this week." and, when that is less, that it may not be enough. */
export function costWords({ minutes, left }) {
  const short = left > 0 && left < minutes ? ` ${CLIPS.short}` : '';
  return `${fill(CLIPS.cost, { m: kaggleTime(minutes) })} ${leftWords(left)}${short}`;
}
