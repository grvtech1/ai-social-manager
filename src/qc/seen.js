// "Have I shown this before?": what a video is marked by and what counts as shown before. Pure data, no file is read.
// It only tells him. It is not a QC check: a QC warning must be ticked before approval (src/content/store.js), this never is.
import { jaccard } from '../core/util.js';
import { GREETING } from './first-frame.js';
import { hookLineOf } from './hook.js';
import { cardsOf } from './seen-cards.js';

/**
 * videos = how many posted videos are compared; a match found in `style` or more of them is his own style (a series title,
 * his usual greeting, one end card) and is left out.
 */
export const SEEN = Object.freeze({ videos: 20, startWords: 4, startSame: 3, titleSame: 0.6, titleShared: 2, style: 5, findings: 5, words: 6 });

const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const rawWords = (text) => String(text ?? '').replace(/['’]/g, '').match(WORD) ?? [];
const lower = (words) => words.map((w) => w.toLowerCase());

function withoutGreeting(text) {
  let rest = String(text ?? '');
  for (;;) {
    rest = rest.replace(/^[\s,.!?:;।-]+/, '');
    if (!GREETING.test(rest)) return rest;
    rest = rest.replace(GREETING, '');
  }
}

/** What he really says: the kept lines of a video made from his takes, else the script's points. */
function saidText(pkg) {
  const kept = pkg.takePlan?.engine === 'lines' ? (pkg.takePlan.lines ?? []).filter((l) => l?.status === 'kept') : [];
  const parts = kept.length ? kept.map((l) => l.text) : (pkg.scenes ?? []).map((s) => s?.narration);
  return parts.filter(Boolean).join(' ');
}

function screenLineOf(pkg) {
  try {
    return String(hookLineOf(pkg) ?? '').trim();
  } catch {
    return String(pkg.cover?.text ?? '').trim(); // an old package without points or cover
  }
}

/** One video's mark: its first words, its first line on screen and the pictures and cards it shows. null: no package to read. */
export function markOf({ contentId, title, date, pkg, timings, fileKey }) {
  if (!pkg || typeof pkg !== 'object') return null;
  const words = rawWords(withoutGreeting(saidText(pkg))).slice(0, SEEN.words);
  return { contentId, title, date, words, screen: screenLineOf(pkg), rendered: Boolean(timings), cards: cardsOf(pkg, timings, fileKey) };
}

function sameStart(a, b) {
  const x = lower(a).slice(0, SEEN.startWords);
  const y = lower(b).slice(0, SEEN.startWords);
  return x.filter((w, i) => w === y[i]).length >= SEEN.startSame;
}

function sameLine(a, b) {
  const x = lower(rawWords(a));
  const y = lower(rawWords(b));
  const shared = new Set(x.filter((w) => y.includes(w))).size;
  return shared >= SEEN.titleShared && jaccard(x, y) >= SEEN.titleSame;
}

const opening = (mark, words) => ({ at: mark.rendered ? 0 : null, shot: mark.rendered ? 0 : null, words });
const older = (mark) => ({ contentId: mark.contentId, title: mark.title, date: mark.date });

function openingFindings(mine, olders) {
  const matching = (test) => {
    const found = olders.filter(test);
    return found.length >= SEEN.style ? [] : found;
  };
  const starts = matching((o) => sameStart(mine.words, o.words));
  const titles = matching((o) => sameLine(mine.screen, o.screen));
  const startWords = (mark) => mark.words.slice(0, SEEN.words).join(' ');
  const finding = (kind, found, wordsOf) => ({ kind, more: found.length - 1, here: opening(mine, wordsOf(mine)), there: { ...older(found[0]), ...opening(found[0], wordsOf(found[0])) } });
  const out = [];
  if (starts.length) out.push(finding('start', starts, startWords));
  if (titles.length) {
    // The same older video for both: one pair of pictures, two sentences.
    if (starts.length && titles.includes(starts[0])) out[0] = { ...out[0], also: 'title' };
    else out.push(finding('title', titles, (mark) => mark.screen));
  }
  return out;
}

const place = (card) => ({ at: card.at, shot: card.shot, words: card.words });

/** A card shown in many of the older videos is part of his style. */
const styleKeys = (mine, olders) => new Set(mine.cards.map((c) => c.key).filter((key) => olders.filter((o) => o.cards.some((c) => c.key === key)).length >= SEEN.style));

function cardFindings(mine, olders, skip) {
  const firsts = mine.cards.filter((card, i) => !skip.has(card.key) && mine.cards.findIndex((c) => c.key === card.key) === i);
  return firsts.flatMap((card) => {
    const found = olders.filter((o) => o.cards.some((c) => c.key === card.key));
    if (!found.length) return [];
    const theirs = found[0].cards.find((c) => c.key === card.key);
    return [{ kind: 'card', card: card.kind, more: found.length - 1, here: place(card), there: { ...older(found[0]), ...place(theirs) } }];
  });
}

/** The same picture in two different points of this video. `inside` also holds where the clip starts and what is marked on a page. */
function twiceFindings(mine, skip) {
  const groups = new Map();
  for (const card of mine.cards) {
    if (skip.has(card.key)) continue;
    const points = groups.get(card.inside) ?? [];
    if (!points.some((c) => c.sceneId === card.sceneId)) groups.set(card.inside, [...points, card]);
  }
  return [...groups.values()].filter((points) => points.length > 1)
    .map((points) => ({ kind: 'twice', card: points[0].kind, times: points.length, here: place(points[0]), there: { contentId: mine.contentId, ...place(points[1]) } }));
}

/** What `mine` shares with `olders` (newest first), most useful first: its opening, a repeat inside itself, then older cards. */
export function compare(mine, olders) {
  const skip = styleKeys(mine, olders);
  const all = [...openingFindings(mine, olders), ...twiceFindings(mine, skip), ...cardFindings(mine, olders, skip)];
  return { findings: all.slice(0, SEEN.findings), moreRepeats: Math.max(0, all.length - SEEN.findings) };
}
