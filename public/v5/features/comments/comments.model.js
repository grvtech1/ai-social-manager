// App v5 Comments: the screen as data. Pure: no DOM, no network, no clock (now is handed in).
// The rules of what waits, the flagged group, the link to the comment and the language tag are v2's inbox model (tested there);
// here are only the things that differ: the order, the tabs, Later, the words and the one main button.
import { toItem, isQueued, commentLang, ageText } from '../../../v2/features/inbox/inbox.model.js';
import { formatHash } from '../../../v2/core/route-parse.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';

export { commentLang };

/** A server's sentence as he reads it: the screen uses no long dashes. */
export const plain = (text) => String(text ?? '').replace(/\s+[\u2013\u2014]\s+(\p{Ll})/gu, (_, c) => `. ${c.toUpperCase()}`).replace(/\s+[\u2013\u2014]\s+/g, '. ');

export const GROUP_ORDER = Object.freeze(['correction', 'question', 'praise', 'other', 'flagged']);
export const CATS = Object.freeze(['all', ...GROUP_ORDER, 'later']);
export const TOOLS = Object.freeze(['paste', 'corrections', 'dm']);
export const TRAY_STEP = 30;
export const LIST_CAP = 200; // the most rows the waiting list gives (src/community/comments.js, listComments)
export const REPLY_LIMIT = 500; // the server sends its own with every row; this is only for a row that has none
/** Anything left in square brackets is a gap the writer could not fill: "[your answer]", "[price]", "[link]". */
const PLACEHOLDER = /\[[^\]\n]{1,80}\]/;

export const plural = (n, forms, vars = {}) => fmt(forms[n === 1 ? 'one' : 'other'], { n, ...vars });

function itemOf(row, { posts, videos, now }) {
  const base = toItem(row, { posts, now });
  const video = base.video ? videos.find((v) => v.id === base.video.id) : null;
  return Object.freeze({
    ...base,
    author: String(row.author ?? '').trim() || COM.viewer,
    named: Boolean(String(row.author ?? '').trim()),
    hasPost: Boolean(row.post_id),
    cover: video?.coverUrl ?? null,
    standardDraft: row.standardDraft === true,
    replyLimit: Number.isInteger(row.replyLimit) ? row.replyLimit : REPLY_LIMIT,
  });
}

/**
 * rows: GET /api/comments?waiting=1, posts: GET /api/posts, videos: the shared app data (for the cover).
 * -> { items: what waits, in the order that matters, held: replies queued to go (with their words, so he can stop one), onWay: how many }.
 */
export function buildBoard({ rows = [], posts = [], videos = [], now }) {
  const onWay = { queued: 0, paused: 0 };
  const waiting = [];
  const held = [];
  for (const row of rows) {
    if (row.sendJob) {
      onWay[row.sendJob === 'paused' ? 'paused' : 'queued'] += 1;
      held.push(Object.freeze({
        id: row.id, name: String(row.author ?? '').trim() || COM.viewer, text: String(row.draft_reply ?? ''), jobId: row.sendJobId ?? null,
        paused: row.sendJob === 'paused', running: row.sendJob === 'running',
      }));
    }
    else if (isQueued(row)) waiting.push(itemOf(row, { posts, videos, now }));
  }
  const rank = (item) => GROUP_ORDER.indexOf(item.cat);
  return Object.freeze({ items: Object.freeze([...waiting].sort((a, b) => rank(a) - rank(b))), held: Object.freeze(held), onWay: Object.freeze(onWay) });
}

export function splitLater(items, laterIds) {
  const set = new Set(laterIds);
  return Object.freeze({ pile: items.filter((i) => !set.has(i.id)), later: items.filter((i) => set.has(i.id)) });
}

export function shownItems({ pile, later }, cat) {
  if (cat === 'later') return later;
  return cat === 'all' ? pile : pile.filter((i) => i.cat === cat);
}

/** The index tabs: a tab with nothing is not shown, except All and the open one. */
export function tabsOf(parts, cat) {
  return CATS.map((key) => Object.freeze({ key, label: COM.tabs[key], n: shownItems(parts, key).length, current: key === cat }))
    .filter((t) => t.n > 0 || t.current || t.key === 'all');
}

/** The line under the heading: who waits, in words. Flagged comments do not wait for an answer. */
/**
 * What the headline must not claim when the list stopped at its most: null when it holds everything. `more`: more wait than are here
 * (`total` from GET /api/comments/waiting, null when that was not answered); else only the flagged ones, which come last, may be short.
 */
export function cutOf({ rows, count, parts, hidden }) {
  if (rows.length < LIST_CAP) return null;
  const here = parts.pile.concat(parts.later);
  const shown = here.filter((i) => i.cat !== 'flagged').length;
  const total = count ? count.waiting - rows.filter((r) => hidden.has(r.id)).length : null; // one just answered is already off
  if (total === null || total > shown) return Object.freeze({ more: true, total, wrong: count?.wrong ?? 0, shown });
  return shown < here.length ? Object.freeze({ more: false, total, shown }) : null;
}

export function headline({ pile, later }, cut = null) {
  const asking = pile.filter((i) => i.cat !== 'flagged');
  const people = new Set(asking.map((i) => (i.named ? `${i.platform}:${i.author}` : i.id))).size;
  const wrong = asking.filter((i) => i.cat === 'correction').length;
  const flagged = pile.length - asking.length;
  const H = COM.head;
  if (cut?.more) {
    const all = [cut.total === null ? fmt(H.cutUnknown, { n: LIST_CAP }) : fmt(H.cutTotal, { n: cut.total })];
    if (cut.wrong) all.push(plural(cut.wrong, H.wrong));
    if (later.length) all.push(plural(later.length, H.later));
    all.push(fmt(H.cutShown, { n: cut.shown }));
    return all.join(' ');
  }
  if (!people && flagged && !later.length) return plural(flagged, H.onlyFlagged);
  const parts = [people ? plural(people, H.wait) : H.none];
  if (wrong) parts.push(plural(wrong, H.wrong));
  if (later.length) parts.push(plural(later.length, H.later));
  if (flagged) parts.push(cut ? fmt(H.flaggedSome, { n: flagged }) : plural(flagged, H.flagged));
  return parts.join(' ');
}

export const chosen = (items, id) => items.find((i) => i.id === id) ?? items[0] ?? null;

/** The id one step up or down; it stops at the ends. */
export function neighbour(items, id, step) {
  const at = items.findIndex((i) => i.id === id);
  if (at < 0) return items[0]?.id ?? null;
  return items[Math.min(items.length - 1, Math.max(0, at + step))].id;
}

/** What comes up by itself when `id` leaves the pile: the one after it, else the one before. */
export function nextAfter(items, id) {
  const at = items.findIndex((i) => i.id === id);
  if (at < 0) return items[0]?.id ?? null;
  return items[at + 1]?.id ?? items[at - 1]?.id ?? null;
}

/** "2 h ago" for the last time the app looked; '' when it never did. */
export const ageOfLook = (iso, now = Date.now()) => ageText(iso, now);

export function replyProblem(text, limit = REPLY_LIMIT) {
  const reply = String(text ?? '').trim();
  if (reply.length > limit) return { kind: 'over', by: reply.length - limit };
  return PLACEHOLDER.test(reply) ? { kind: 'placeholder' } : null;
}

/** The one main button, or null (a flagged comment has none; a check has its own two). `connected: false` = its platform is not. */
export function mainButton(item, { text = '', connected = true, drafting = false } = {}) {
  if (item.cat === 'flagged' || item.sendState === 'check') return null;
  if (!text.trim()) return { kind: 'draft', label: drafting ? COM.main.drafting : COM.main.draft, disabled: drafting };
  const kind = item.canSend && connected ? 'send' : 'copy';
  const label = kind === 'copy' ? COM.main.copy : item.sendState === 'again' ? COM.main.again : COM.main.send;
  return { kind, label, disabled: Boolean(replyProblem(text, item.replyLimit)) };
}

export function viewOf(params = {}) {
  return {
    cat: CATS.includes(params.cat) ? params.cat : 'all',
    id: typeof params.id === 'string' && params.id ? params.id : null,
    view: TOOLS.includes(params.view) ? params.view : '',
  };
}

export const hashOf = ({ cat = 'all', id = null, view = '' } = {}) => formatHash({
  name: 'comments', params: { ...(view ? { view } : {}), ...(cat !== 'all' ? { cat } : {}), ...(id ? { id } : {}) },
});
