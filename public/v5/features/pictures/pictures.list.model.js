// UI3 step 9: Picture posts, the list. Pure: rows of GET /api/image-posts in, rows to draw out. The state keys, the own-file rule, the language
// mark and the words for a post live on one platform and not another are the older Posts screen's own (public/v2/features/posts), not copied.
import { LIMITS, langOf, ownFile, stateKey } from '../../../v2/features/posts/posts.api.js';
import { publishWords } from '../../../v2/features/posts/publish-words.js';
import { PIC } from '../../strings/en.pictures.js';
import { fmt } from '../../strings/en.js';

const L = PIC.list;
const KEY = Object.freeze({ published: 'posted' }); // the older screen says published, he says posted
const TONE = Object.freeze({ making: 'run', review: 'warn', approved: 'warn', publishing: 'run', posted: 'ok', failed: 'bad', rejected: '', other: '' });
const ORDER = Object.freeze(['review', 'approved', 'making', 'publishing', 'failed', 'posted', 'rejected', 'other']); // what needs him first
const NEEDS_HIM = new Set(['review', 'approved']);

/** One state word for a server state: { key, text, tone }. A state this file does not know keeps its own written text under key 'other'. */
export function stateWord(state) {
  const old = stateKey(state);
  const key = old === 'other' ? 'other' : (KEY[old] ?? old);
  return Object.freeze({ key, text: key === 'other' ? String(state ?? '') : PIC.state[key], tone: TONE[key] ?? '' });
}

const thumbOf = (r) => [r.cover, ...(Array.isArray(r.slideImages) ? r.slideImages : [])].find(ownFile) ?? null;
const countText = (n) => (n === 0 ? L.noPictures : n === 1 ? L.picturesOne : fmt(L.pictures, { n }));

function rowOf(r) {
  const word = stateWord(r.state);
  const count = Number(r.slides) || 0;
  return Object.freeze({
    id: String(r.id), href: `#/pictures/${encodeURIComponent(r.id)}`, title: String(r.title || '') || PIC.untitled, lang: langOf(r.title),
    key: word.key, word: word.text, tone: word.tone, action: PIC.rowAction[word.key] ?? L.open,
    thumb: thumbOf(r), count, countText: countText(count), line: publishWords(r).line,
  });
}

const ranked = (rows) => rows.map((row, at) => ({ row, at })).sort((a, b) => ORDER.indexOf(a.row.key) - ORDER.indexOf(b.row.key) || a.at - b.at).map(({ row }) => row);

// The list in parts, so a long one reads at a glance: what waits for him first, what is finished below it.
const GROUPS = Object.freeze([['turn', ['review', 'approved']], ['moving', ['making', 'publishing']], ['failed', ['failed']], ['posted', ['posted']], ['away', ['rejected', 'other']]]);
const groupsOf = (rows) => Object.freeze(GROUPS.map(([key, keys]) => Object.freeze({ key, title: L.group[key], rows: Object.freeze(rows.filter((r) => keys.includes(r.key))) })).filter((g) => g.rows.length));

/** The page: { rows (needs him first), groups (the same rows under their headings), total, waiting (his turn to approve or post), capped (the server stops at 60), empty }. */
export function listModel(rows) {
  const own = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === 'object' && typeof r.id === 'string' && r.id);
  const drawn = ranked(own.map(rowOf));
  return Object.freeze({ rows: Object.freeze(drawn), groups: groupsOf(drawn), total: drawn.length, waiting: drawn.filter((r) => NEEDS_HIM.has(r.key)).length, capped: own.length >= LIMITS.listCap, empty: drawn.length === 0 });
}

const MINUTE = 60_000;
/**
 * How long the list waits before it reads itself again: a few seconds while a post was started or changed in the last minutes, half a minute while one is
 * still being made up to an hour later, null when none is. A row does not say that its making stopped, so an older one is not asked about for ever.
 */
export function listPollMs(rows, now = Date.now()) {
  const ages = (Array.isArray(rows) ? rows : []).filter((r) => r?.state === 'generating').map((r) => now - Date.parse(r.updatedAt ?? r.createdAt ?? '')).filter(Number.isFinite);
  const youngest = Math.min(...ages);
  return youngest < 5 * MINUTE ? 4000 : youngest < 60 * MINUTE ? 30_000 : null;
}

/** How many wait for him (the same rule as the list): Home and My videos say it. */
export const waitingCount = (rows) => listModel(rows).waiting;
