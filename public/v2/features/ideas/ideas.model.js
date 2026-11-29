// R4-V2 P6-B3: the Ideas queue as pure data (no DOM, no network, no timer at import: runs under node --test).
// - buildIdeas() turns GET /api/topics?status=candidate into the queue order: big stories first, then the week's picks (v1's own
//   pickWeeklyTopics, reused from public/js/picks.js), then the rest in score order. Nothing is dropped.
// - The queue is an immutable value: pick, step, defer (Later), settle (Start or Drop) and restore (Undo) each return a new one, and
//   `done + left = total` holds after every move (the "total stays equal" rule).
// - createCommitWindow() holds a Drop for a few seconds so Undo is real: the server has no "un-dismiss", so nothing is sent until the window ends.
// - triageKey() is the key map of the page (J K / arrows, Enter, L, X, U), as a function of the event and where focus is.
import { pickWeeklyTopics, bigStoryLane, whyChips, whyUp } from '../../../js/picks.js';

export const TITLE_MIN = 5; // the server's rule for a topic of his own (src/web/api-content.js)
export const TITLE_MAX = 120;
export const UNDO_WINDOW_MS = 10_000;
/** The reasons a drop can give: `value` is what the server accepts (research/collector.js DISMISS_REASONS, a test keeps them equal), `key` names the label in strings/en.js. */
export const DROP_REASONS = Object.freeze([
  { value: 'Off-topic', key: 'offTopic' }, { value: 'Old news', key: 'seenIt' }, { value: 'Just PR', key: 'justPr' },
  { value: 'Wrong facts', key: 'wrongFacts' }, { value: 'Not for India', key: 'notIndia' },
].map(Object.freeze));
const MAX_LINKS = 3;

const KIND_OF = Object.freeze({ ai_tool: 'tool', tech_gadget: 'gadget', ai_tech_news: 'news', workaround: 'howto', security_incident: 'security' });
// Whole Hinglish words (the same idea as the comments in the prototype). One hit marks the title lang="hi-Latn" for screen readers.
const HINGLISH = new Set([
  'hai', 'kya', 'kaise', 'kaunsa', 'mein', 'nahi', 'karo', 'banao', 'hatao', // hinglish-ok: detector word list, marks a Hinglish title for lang=hi-Latn
  'kab', 'wala', 'chahiye', 'kyun', 'aur', 'bhi', 'mat', 'hota', 'hoga', 'kaam', // hinglish-ok: detector word list, marks a Hinglish title for lang=hi-Latn
  'ka', 'ki', 'ke', 'ab', // hinglish-ok: detector word list, marks a Hinglish title for lang=hi-Latn
]);
const EMOJI_LEAD = /^\p{Extended_Pictographic}\uFE0F?\s*/u;
const HTTP = /^https?:\/\/[^\s"'<>]+$/i; // the same test as lib.js webUrl()

export const isHinglish = (text) => String(text ?? '').toLowerCase().split(/[^a-z]+/).some((w) => HINGLISH.has(w));

const isTopic = (t) => Boolean(t) && typeof t === 'object' && typeof t.id === 'string' && typeof t.title === 'string' && t.title !== '';
const text = (v) => String(v ?? '');

/** One topic as the card shows it. Only http(s) links survive; chips lose the emoji the v1 helper adds. */
export function toIdea(topic, now = Date.now()) {
  const evidence = Array.isArray(topic.evidence) ? topic.evidence.filter(Boolean) : [];
  const publishers = [...new Set(evidence.map((e) => text(e.publisher)).filter(Boolean))];
  const seen = new Set();
  const links = evidence
    .filter((e) => HTTP.test(text(e.url)))
    .filter((e) => !seen.has(e.url) && seen.add(e.url))
    .slice(0, MAX_LINKS)
    .map((e) => ({ publisher: text(e.publisher), title: text(e.title) || text(e.publisher), url: text(e.url) }));
  const category = topic.demand?.contentCategory ?? topic.breakdown?.contentCategory?.value;
  return Object.freeze({
    id: topic.id,
    title: topic.title,
    lang: isHinglish(topic.title) ? 'hi-Latn' : '',
    kind: KIND_OF[category] ?? 'other',
    sources: publishers.length,
    publishers: Object.freeze(publishers.slice(0, MAX_LINKS)),
    links: Object.freeze(links),
    why: whyUp(topic, now),
    chips: Object.freeze(whyChips(topic, now).map((c) => c.text.replace(EMOJI_LEAD, ''))),
    takeaway: text(topic.idea?.takeaway),
    big: Boolean(topic.demand?.bigStory),
    timeSensitive: topic.kind === 'time_sensitive',
    expiresAt: topic.expires_at ?? null,
    // daily: { rank, why } when this topic was ranked by GET /api/topics pickDaily; null otherwise
    daily: topic.daily ? Object.freeze({ rank: topic.daily.rank, why: String(topic.daily.why ?? '') }) : null,
    // insight: one-sentence plain-text from C7 (free AI, capped at 200 chars); null when unavailable
    insight: text(topic.demand?.insight?.text).slice(0, 200) || null,
  });
}

/**
 * The queue order: daily picks first (topics with .daily.rank from GET /api/topics), then big
 * stories from the remainder, then the week's picks, then everything else in score order.
 * When no topic carries a daily rank (e.g. older API or offline fixture), behaviour falls back
 * to the previous big-stories-first order so the page never goes blank.
 */
export function buildIdeas(topics, now = Date.now()) {
  const open = (Array.isArray(topics) ? topics : []).filter((t) => isTopic(t) && (!t.status || t.status === 'candidate'));

  // 1. Daily picks (annotated by GET /api/topics), sorted by rank asc
  const daily = open
    .filter((t) => t.daily?.rank)
    .sort((a, b) => (a.daily.rank - b.daily.rank) || (b.score ?? 0) - (a.score ?? 0));
  const dailyIds = new Set(daily.map((t) => t.id));

  // 2. Remainder: big stories → weekly picks → rest (backward compat for topics without a daily rank)
  const remainder = open.filter((t) => !dailyIds.has(t.id));
  const lane = bigStoryLane(remainder);
  const taken = new Set(lane.map((t) => t.id));
  const picks = pickWeeklyTopics(remainder.filter((t) => !taken.has(t.id)), now);
  picks.forEach((t) => taken.add(t.id));
  const rest = remainder.filter((t) => !taken.has(t.id));

  return Object.freeze([...daily, ...lane, ...picks, ...rest].map((t) => toIdea(t, now)));
}

// ---------- the queue (immutable) ----------
/** { items: { id -> Idea }, order: id[], cur: id|null, done, total, capped } (capped: the server cut the list, so counts say "or more") */
export function createQueue(ideas, { capped = false } = {}) {
  const list = Array.isArray(ideas) ? ideas : [];
  const order = list.map((i) => i.id);
  return Object.freeze({ items: Object.freeze(Object.fromEntries(list.map((i) => [i.id, i]))), order: Object.freeze(order), cur: order[0] ?? null, done: 0, total: order.length, capped: Boolean(capped) });
}

export function queueView(q) {
  return Object.freeze({ open: q.order.map((id) => q.items[id]), current: q.cur ? q.items[q.cur] ?? null : null, done: q.done, left: q.order.length, total: q.total, capped: q.capped });
}

const next = (q, patch) => Object.freeze({ ...q, ...patch });

export function pick(q, id) {
  return id === q.cur || !q.order.includes(id) ? q : next(q, { cur: id });
}

export function step(q, dir) {
  if (!q.order.length) return q;
  const at = Math.max(0, q.order.indexOf(q.cur));
  const to = Math.max(0, Math.min(q.order.length - 1, at + (dir < 0 ? -1 : 1)));
  return q.order[to] === q.cur ? q : next(q, { cur: q.order[to] });
}

/** Later: the open idea goes to the back and the next one opens. */
export function defer(q) {
  if (q.order.length < 2 || !q.cur) return q;
  const at = q.order.indexOf(q.cur);
  const upNext = q.order[(at + 1) % q.order.length];
  return next(q, { order: Object.freeze([...q.order.filter((id) => id !== q.cur), q.cur]), cur: upNext });
}

/** Start or Drop: the open idea leaves the queue and counts as done; the next one opens at the same place. `index` is for Undo. */
export function settle(q) {
  if (!q.cur) return { q, item: null, index: -1 };
  const index = q.order.indexOf(q.cur);
  const order = q.order.filter((id) => id !== q.cur);
  return { q: next(q, { order: Object.freeze(order), cur: order[index] ?? order[index - 1] ?? null, done: q.done + 1 }), item: q.items[q.cur], index };
}

/** Undo of settle: the idea returns to its place and opens again. */
export function restore(q, item, index) {
  if (!item || q.order.includes(item.id) || !q.items[item.id]) return q;
  const order = [...q.order];
  order.splice(Math.max(0, Math.min(index, order.length)), 0, item.id);
  return next(q, { order: Object.freeze(order), cur: item.id, done: Math.max(0, q.done - 1) });
}

/** Which rows of the queue are drawn: all of them when few, else `size` rows that always include the open idea. { start, end } of a slice. */
export function windowOf(order, cur, size) {
  if (order.length <= size) return { start: 0, end: order.length };
  const at = Math.max(0, order.indexOf(cur));
  const start = Math.max(0, Math.min(at - Math.floor(size / 2), order.length - size));
  return { start, end: start + size };
}

// ---------- the undo window ----------
/**
 * Holds ONE staged item for `ms`, then sends it with commit(item). stage() sends the previous one first; undo() takes it back unsent;
 * flush() sends it now (leaving the page, starting another idea). A failed send goes to onError(err, item) and never throws.
 * timers = { setTimeout, clearTimeout } (tests pass fakes).
 */
export function createCommitWindow({ commit, onError = null, ms = UNDO_WINDOW_MS, timers = globalThis }) {
  let staged = null;
  let timer = null;
  let chain = Promise.resolve();
  const clear = () => { if (timer !== null) { timers.clearTimeout(timer); timer = null; } };
  const send = (item) => { chain = chain.then(() => commit(item)).catch((err) => { onError?.(err, item); }); };
  function flush() {
    clear();
    if (staged === null) return;
    const item = staged;
    staged = null;
    send(item);
  }
  return Object.freeze({
    stage(item) { flush(); staged = item; timer = timers.setTimeout(flush, ms); },
    // a copy with the change: the object that was staged is never edited; false when nothing is held
    amend(patch) { if (staged === null) return false; staged = { ...staged, ...patch }; return true; },
    undo() { clear(); const item = staged; staged = null; return item; },
    flush,
    pending: () => staged,
    settled: () => chain,
  });
}

// ---------- words that are checked ----------
/** null when the title can go to the server, else why not: 'empty' | 'short' | 'long'. */
export function titleProblem(title) {
  const len = String(title ?? '').trim().length;
  if (len === 0) return 'empty';
  if (len < TITLE_MIN) return 'short';
  return len > TITLE_MAX ? 'long' : null;
}

// ---------- the key map ----------
/**
 * ev = { key, ctrlKey, metaKey, altKey }; ctx = { singleKeys, typing, dialogOpen, interactive, onCurrentRow, inZone }.
 * Returns 'next' | 'previous' | 'start' | 'later' | 'drop' | 'undo' | null.
 * Letters are single-key shortcuts and stop when he turns them off; Enter and the arrows are not (WCAG 2.1.4 is about character keys).
 * Enter on a button or link is the browser's own click, except on the open idea's own row, where it starts the idea.
 * Start, Later and Drop also need inZone (focus is in the queue, or nowhere): after a route change focus is on the page heading, and a stray
 * Enter or X there must not start or drop an idea. Moving and Undo work from anywhere on the page.
 */
export function triageKey(ev, ctx) {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ctx.typing || ctx.dialogOpen) return null;
  if (ev.key === 'Enter') return ctx.inZone && (!ctx.interactive || ctx.onCurrentRow) ? 'start' : null;
  if (ev.key === 'ArrowDown') return 'next';
  if (ev.key === 'ArrowUp') return 'previous';
  if (!ctx.singleKeys) return null;
  const action = { j: 'next', k: 'previous', l: 'later', x: 'drop', u: 'undo', r: 'reason' }[String(ev.key).toLowerCase()] ?? null;
  return !ctx.inZone && (action === 'later' || action === 'drop') ? null : action; // 'reason' only moves focus, like moving and Undo: it works from anywhere
}
