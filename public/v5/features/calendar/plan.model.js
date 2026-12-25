// App v5 Calendar: the plan slots (the 30-day plan) as items of a day, and the preview of "Fill empty days" and "Plan again": exactly which days
// change, worked out from the same facts the server uses, before anything is sent. Pure and immutable: no DOM, no network.
import { buildStrip } from '../home/week.model.js';
import { oneItem } from '../home/next.model.js';

export const OPEN = Object.freeze(['planned', 'in_production']);
export const PLAN_DAYS = 30; // the plan the server makes: this many days from tomorrow
const SORT = (a, b) => Number(b.open) - Number(a.open) || a.index - b.index;

/** What the slot's one main action is: make it, choose its topic, open its video, or (a closed slot) edit it. */
function nextOf(slot, video) {
  if (!OPEN.includes(slot.status)) return Object.freeze({ kind: 'edit' });
  if (slot.content_id) {
    const step = video ? oneItem(video) : null;
    return Object.freeze(step ? { kind: 'open', href: `#/${step.to}/${encodeURIComponent(step.id)}` } : { kind: 'wait', href: '#/videos' });
  }
  return Object.freeze({ kind: slot.topic_id ? 'make' : 'topic' });
}

/** A slot the server sent as an item of its day. */
export function planItem(slot, videos = []) {
  const video = slot.content_id ? videos.find((v) => v.id === slot.content_id) ?? null : null;
  return Object.freeze({
    id: slot.id, date: slot.date, index: Number(slot.slot_index) || 0, title: slot.title ?? '', hook: slot.hook ?? '', notes: slot.notes ?? '',
    status: slot.status, topicId: slot.topic_id ?? null, contentId: slot.content_id ?? null, open: OPEN.includes(slot.status),
    next: nextOf(slot, video),
  });
}

/** The slots of the answer as items. A slot whose video already sits on a day of the week is left out: the video is shown there. */
export function planItems(slots, videos, shownVideoIds = new Set()) {
  return Object.freeze((Array.isArray(slots) ? slots : []).filter((s) => !(s.content_id && shownVideoIds.has(s.content_id))).map((s) => planItem(s, videos)).sort(SORT));
}

/** A slot nobody has started: planned, with no video made from it. Only these are ever re-planned. */
export const notStarted = (slot) => slot.status === 'planned' && !slot.content_id;

/**
 * The days a Fill or a Plan again would change.
 * mode 'fill': empty days get new slots; nothing that exists is touched. mode 'again': the slots nobody has started are replaced too.
 * A day with a post, a video or a started slot is never touched: it goes in `skipDates`, which the server is told to leave alone.
 * -> { mode, start, end, days: [{ date, adds, replaces: [title] }], skipDates, untouched, count }. count = days that change; untouched = days left alone
 * for a script, a video or a post (skipDates also holds the days that already have their plans, which Fill never calls empty).
 */
export function previewChange({ mode, start, days = PLAN_DAYS, slots = [], videos = [], now, tz, time = '', perDay = 1 }) {
  const strip = buildStrip({ videos, now, tz, time, from: start, days });
  const byDate = Map.groupBy(Array.isArray(slots) ? slots : [], (s) => s.date);
  const rows = strip.map(({ date, entries }) => {
    const here = byDate.get(date) ?? [];
    const busy = entries.length > 0 || here.some((s) => s.content_id || s.status === 'in_production' || s.status === 'done');
    const used = new Set(here.filter((s) => mode !== 'again' || !notStarted(s)).map((s) => Number(s.slot_index) || 0));
    const full = mode === 'fill' && here.length >= Math.max(1, perDay); // it has its plans already, wherever they sit in the day: not an empty day
    const adds = Array.from({ length: Math.max(1, perDay) }, (_, k) => k).filter((k) => !used.has(k)).length;
    const replaces = mode === 'again' ? here.filter(notStarted).map((s) => s.title ?? '') : [];
    return { date, busy, full, adds, replaces };
  });
  const skipDates = rows.filter((r) => r.busy || r.full).map((r) => r.date);
  const untouched = rows.filter((r) => r.busy).length; // days with a script, a video or a post
  const changed = rows.filter((r) => !r.busy && !r.full && (r.adds > 0 || r.replaces.length > 0)).map(({ date, adds, replaces }) => Object.freeze({ date, adds, replaces: Object.freeze(replaces) }));
  return Object.freeze({ mode, start, end: strip.at(-1).date, days: Object.freeze(changed), skipDates: Object.freeze(skipDates), untouched, count: changed.length });
}
