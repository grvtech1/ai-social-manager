// Results: "Add the numbers" for one post at one age. Pure: what the form asks for, and the check before anything is sent.
import { STRINGS, fmt } from '../../strings/en.js';

const T = STRINGS.results.same.add;
const MS_PER_HOUR = 3_600_000;
const MAX_COUNT = 10_000_000_000;

/** The numbers the server accepts per platform (src/analytics/post-comparison.js EDITABLE): the form name, and the metric it becomes. */
const FIELDS = Object.freeze({
  youtube: [{ name: 'shownInFeed', metric: 'shownInFeed', max: MAX_COUNT, whole: true }, { name: 'stayedPct', metric: 'stayedToWatchPct', max: 100, whole: false, percent: true }],
  instagram: [{ name: 'skipRate', metric: 'reels_skip_rate', max: 100, whole: false, percent: true }],
});
const round2 = n => Math.round(n * 100) / 100;
/** The reading must be from 65% to 135% of the check-in age (src/analytics/snapshots.js windowOf). */
export const windowOf = hours => [round2(hours * 0.65), round2(hours * 1.35)];

/**
 * What the form for `post` at `hours` asks for, or null when there is nothing to add: the post is not that old yet, or every number is there.
 * `metrics` are the readings the post has at that age. { postId, hours, fields, needsAge, window, ageNow }
 */
export function entryPlan(post, hours, metrics, now) {
  if (!post.availableHours.includes(hours)) return null;
  const fields = (FIELDS[post.platform] ?? []).filter(f => !metrics[f.metric]).map(f => ({ ...f, label: T.fields[f.name], short: T.short[f.name] }));
  if (!fields.length) return null;
  return { postId: post.id, hours, fields, needsAge: hours !== post.currentHours, window: windowOf(hours), ageNow: (now - Date.parse(post.publishedAt)) / MS_PER_HOUR };
}

const bad = (field, message) => ({ field, message });

// What Studio shows when a number is copied: plain digits, or thousands groups (2,400 and 1,20,000), then a % on the percent boxes. Nothing else.
const PLAIN = /^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})*,\d{3})(?:\.\d+)?$/;
export const numberOf = (f, text) => {
  const plain = f.percent ? text.replace(/\s*%$/, '') : text;
  return PLAIN.test(plain) ? Number(plain.replaceAll(',', '')) : null;
};

function fieldError(f, text) {
  const n = numberOf(f, text);
  if (n === null) return bad(f.name, T.unclear);
  if (f.whole && !Number.isInteger(n)) return bad(f.name, fmt(T.whole, { label: f.label }));
  if (n > f.max) return bad(f.name, fmt(T.max, { label: f.label, max: f.max }));
  return null;
}

function ageError(plan, text) {
  if (text === '') return bad('readingAgeHours', T.ageNeeded);
  const n = Number(text);
  const [from, to] = plan.window;
  if (!Number.isFinite(n) || n < from || n > to) return bad('readingAgeHours', fmt(T.ageWindow, { from, to }));
  return n > plan.ageNow ? bad('readingAgeHours', T.ageFuture) : null;
}

/**
 * `raw`: { values: { name: text }, readingAgeHours: text } as typed. -> { errors: [{ field, message }], body } where body is what the numbers
 * route reads ({ hours, values, readingAgeHours? }), or null while there are errors. A blank box is left out; a typed 0 is a number.
 */
export function checkEntry(plan, raw) {
  const typed = plan.fields.map(f => ({ f, text: String(raw.values?.[f.name] ?? '').trim() })).filter(t => t.text !== '');
  const errors = [...(typed.length ? [] : [bad('form', T.blank)]), ...typed.map(t => fieldError(t.f, t.text)).filter(Boolean)];
  const age = plan.needsAge ? ageError(plan, String(raw.readingAgeHours ?? '').trim()) : null;
  if (age) errors.push(age);
  if (errors.length) return { errors, body: null };
  const body = { hours: plan.hours, values: Object.fromEntries(typed.map(t => [t.f.name, numberOf(t.f, t.text)])) };
  return { errors, body: plan.needsAge ? { ...body, readingAgeHours: Number(String(raw.readingAgeHours).trim()) } : body };
}
