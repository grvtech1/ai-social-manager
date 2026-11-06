// R4-V2 P6-B2: the Inbox as data. Pure at import (no DOM, no network, no timer): turns the rows of GET /api/comments (and the posts of GET /api/posts,
// for "On <video>") into queue items for pp-triage, and says what Enter does on each card. Nothing here draws or calls the server.
// Real row: { id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, draft_reply, source, needsCheck }
//   category: question | correction | spam | sensitive | praise | other        (src/community/comments.js classifyComment)
//   status:   new | drafted | approved | sending | sent | ignored | flagged     (updateComment sets new, drafted, approved, ignored, flagged, and sent only as "mark as sent" from
//             approved or sending; "sending" is set by the send itself, never by updateComment, and a sending reply accepts no other change)
//   needsCheck: true when the app was interrupted sending the reply or its last try may be on the platform (listComments); the Inbox shows it in its check state
//   source:   'api' (fetched; the app can reply) | 'manual_import' (pasted in; sendReply refuses it)
import { STRINGS } from '../../strings/en.js';
import { formatHash } from '../../core/route-parse.js';

const T = STRINGS.inbox;
const fmt = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
const plural = (n, forms, vars = {}) => fmt(forms[n === 1 ? 'one' : 'other'], { n, ...vars });

/** The five groups of the filter, in the order they are listed. spam and sensitive are one group: "flagged" (no reply is drafted for either). */
export const CATS = Object.freeze(['question', 'correction', 'praise', 'other', 'flagged']);
const PLATFORMS = Object.freeze({ youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' });
const WAITING = new Set(['new', 'drafted', 'flagged']);

export function categoryOf(c) {
  if (c.status === 'flagged' || c.category === 'spam' || c.category === 'sensitive') return 'flagged';
  return CATS.includes(c.category) ? c.category : 'other'; // an unknown category is shown, never dropped
}

/** The app can send this reply itself only for a comment it fetched (sendReply refuses an imported one). */
const sendable = (c) => c.source === 'api' && Boolean(c.remote_comment_id);

/**
 * The server's own flag (GET /api/comments, listComments): the app was interrupted while sending this reply, or its last try may already be on the platform.
 * The reply waits for his check whatever its status says ("sending" included); only an approved or sending reply can carry it, so a stale flag never brings a sent one back.
 */
const needsCheck = (c) => c.needsCheck === true && (c.status === 'approved' || c.status === 'sending');

/** A comment waits for him when it is new, drafted or flagged, or approved and sendable (a send that failed put it back), or the server says it needs a check. */
export const isQueued = (c) => WAITING.has(c.status) || needsCheck(c) || (c.status === 'approved' && sendable(c));

// ---------- language ----------
// Hinglish = Hindi in Roman letters. STRONG words are enough in a very short comment; WEAK ones also look like English or names, so they only count in company.
const STRONG = new Set('kya kaise kaisa kyun kyu kab kaun kitna kitni aap mujhe hai hain nahi nahin nhi bhai yaar accha acha achha bahut bohot shukriya dhanyavad badhiya mast zabardast'.split(' ')); // hinglish-ok: detection words for lang="hi-Latn", never shown
const WEAK = new Set('mein se ko ka ki ke ye yeh wo woh aur bhi lekin magar abhi phir kuch sab tha thi raha rahi rahe hoga hogi tum tumhe mera meri tera teri apna apni sahi galat bilkul karna karo dost baat'.split(' ')); // hinglish-ok: detection words for lang="hi-Latn", never shown
const SHORT_COMMENT_WORDS = 3;

/** 'hi-Latn' for Hinglish, 'hi' for Hindi script, '' for anything else (the page sets lang= only when this is not empty). */
export function commentLang(text) {
  const s = String(text ?? '');
  if (/[ऀ-ॿ]/.test(s)) return 'hi';
  const words = s.toLowerCase().match(/[a-z]+/g) ?? [];
  const strong = new Set(words.filter((w) => STRONG.has(w))).size;
  const weak = new Set(words.filter((w) => WEAK.has(w))).size;
  const hinglish = strong >= 2 || (strong >= 1 && (weak >= 1 || words.length <= SHORT_COMMENT_WORDS)) || weak >= 3;
  return hinglish ? 'hi-Latn' : '';
}

export function initials(name) {
  const letters = String(name ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0].toUpperCase());
  return letters.join('') || '?';
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5 min ago", "3 h ago", "2 days ago"; '' when the date is not a date. `now` is passed in (ms), never read here. */
export function ageText(iso, now) {
  const then = Date.parse(iso ?? '');
  if (!Number.isFinite(then)) return '';
  const diff = now - then;
  if (diff < MINUTE) return T.age.now;
  if (diff < HOUR) return fmt(T.age.min, { n: Math.floor(diff / MINUTE) });
  if (diff < DAY) return fmt(T.age.hour, { n: Math.floor(diff / HOUR) });
  return plural(Math.floor(diff / DAY), T.age.day);
}

// ---------- rows -> items ----------
const VIDEO_ID = /^[\w-]{6,20}$/; // a YouTube video id; anything else is not trusted into a link
const httpsUrl = (u) => { try { const p = new URL(String(u)); return p.protocol === 'https:' ? p.href : null; } catch { return null; } };

/**
 * Where the comment can be read on its platform (so he can check that a reply is there): YouTube opens the video at that comment (watch?v=...&lc=<comment>),
 * Instagram has no link to one comment, so it opens the post. null when the post is not known. Only https, never a guess from text we do not trust.
 */
export function commentUrl(c, post) {
  if (!post) return null;
  if (c.platform === 'youtube' && VIDEO_ID.test(String(post.remote_id ?? ''))) {
    const q = new URLSearchParams({ v: post.remote_id });
    if (c.remote_comment_id) q.set('lc', c.remote_comment_id);
    return `https://www.youtube.com/watch?${q}`;
  }
  return httpsUrl(post.remote_url);
}

/** One queue item. `posts` = GET /api/posts rows ({ id, content_id, title }), used to name the video; a post that is not listed leaves video null. */
export function toItem(c, { posts = [], now = Date.now() } = {}) {
  const post = c.post_id ? posts.find((p) => p.id === c.post_id) : null;
  const author = String(c.author ?? '').trim() || T.viewer;
  const text = String(c.text ?? '');
  const draft = String(c.draft_reply ?? '');
  return Object.freeze({
    id: c.id, cat: categoryOf(c), flag: c.category === 'sensitive' ? 'sensitive' : 'spam',
    platform: c.platform, platformName: PLATFORMS[c.platform] ?? String(c.platform ?? ''),
    author, initials: initials(author), text, lang: commentLang(text),
    draft, draftLang: commentLang(draft), status: c.status, canSend: sendable(c),
    // The check card: Enter never sends it, he chooses (planOf). lastSendJobId = the try the server asks him to check; the confirm sends it back, so a page
    // that is out of date cannot confirm a newer try (absent when the server names none).
    ...(needsCheck(c) ? { sendState: 'check', ...(typeof c.lastSendJobId === 'string' && c.lastSendJobId ? { lastSendJobId: c.lastSendJobId } : {}) } : {}),
    video: post ? Object.freeze({ id: post.content_id, title: String(post.title ?? '') }) : null, url: commentUrl(c, post),
    age: ageText(c.published_at ?? c.fetched_at, now),
  });
}

/** The comments that wait, in the order the server gave them (newest fetched first). */
export const toItems = (rows, opts) => rows.filter(isQueued).map((c) => toItem(c, opts));

/**
 * What Enter does on the card, the one primary button: 'draft' (write one), 'send', 'copy' (an imported comment), 'drop' (flagged: no reply is drafted) or 'check'
 * (the last try may already be on the platform: Enter never sends it, he chooses). sendState 'again' = the last try provably posted nothing: the same plan, another label.
 */
export function planOf(item) {
  if (item.cat === 'flagged') return 'drop';
  if (item.sendState === 'check') return 'check';
  if (!item.draft.trim()) return 'draft';
  return item.canSend ? 'send' : 'copy';
}

// ---------- the address and the words above the queue ----------
/** `?cat=` and `?id=` of the address; a value that is not a known group, or an empty id, is ignored. */
export function parseView(params = {}) {
  const cat = CATS.includes(params.cat) ? params.cat : 'all';
  const id = typeof params.id === 'string' && params.id !== '' ? params.id : null;
  return { cat, id };
}

/** The address for a view: the default group and no selection add nothing. */
export const hashFor = ({ cat = 'all', id = null } = {}) => formatHash({ name: 'inbox', params: { ...(cat !== 'all' ? { cat } : {}), ...(id ? { id } : {}) } });

/** The day line from counts() of the queue: { empty, strong, rest, text, tail }. The groups in it add up to the total. `capped`: the server cap was hit, so the total is a floor. */
export function daySummary(counts, { capped = false } = {}) {
  if (!counts.all) return Object.freeze({ empty: true, strong: '', rest: '', text: T.summary.none, tail: '' });
  const groups = CATS.filter((k) => counts.byCat[k]).map((k) => plural(counts.byCat[k], T.summary.groups[k])).join(', ');
  const strong = plural(counts.all, capped ? T.summary.strongCapped : T.summary.strong);
  const rest = plural(counts.all, T.summary.rest, { groups });
  return Object.freeze({ empty: false, strong, rest, text: `${strong}${rest}`, tail: T.summary.tail });
}

/** The filter: All first, then each group that has comments (and the open group even at zero). Every n comes from counts(); All reads "44+" when the cap was hit. */
export function filterOptions(counts, active = 'all', { capped = false } = {}) {
  const shown = CATS.filter((k) => counts.byCat[k] || k === active);
  return [{ value: 'all', label: T.cats.all, n: capped ? `${counts.all}+` : counts.all }, ...shown.map((k) => ({ value: k, label: T.cats[k], n: counts.byCat[k] ?? 0 }))];
}
