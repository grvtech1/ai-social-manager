// "Have I shown this before?": what a video is marked by and what counts as shown before. Pure data, no file is read.
// It only tells him. It is not a QC check: a QC warning must be ticked before approval (src/content/store.js), this never is.
import { hookLineOf } from './hook.js';
import { cardsOf, sameCard, samePicture } from './seen-cards.js';
import { openingOf, sameStart, sameLine } from './seen-words.js';

/**
 * videos = how many posted videos are compared; a match found in `style` or more of them is his own style (a series title,
 * his usual greeting, one end card) and is left out.
 */
export const SEEN = Object.freeze({ videos: 20, style: 5, findings: 5 });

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

/** One video's mark: how it starts, its first line on screen and the pictures and cards it shows. null: no package to read. */
export function markOf({ contentId, title, date, pkg, timings, fileKey }) {
  if (!pkg || typeof pkg !== 'object') return null;
  const start = openingOf(saidText(pkg));
  return { contentId, title, date, ...start, screen: screenLineOf(pkg), rendered: Boolean(timings), cards: cardsOf(pkg, timings, fileKey) };
}

const opening = (mark, words) => ({ at: mark.rendered ? 0 : null, shot: mark.rendered ? 0 : null, words });
const older = (mark) => ({ contentId: mark.contentId, title: mark.title, date: mark.date });

/** The older videos that start alike or open on the same line. 5 or more of them: his style, which is said and not a finding. */
function openingFindings(mine, olders) {
  const usual = [];
  const matching = (kind, test, words) => {
    const found = olders.filter(test);
    if (found.length < SEEN.style) return found;
    usual.push({ kind, count: found.length, words });
    return [];
  };
  const starts = matching('start', (o) => sameStart(mine, o), mine.said);
  const titles = matching('title', (o) => sameLine(mine.screen, o.screen), mine.screen);
  const finding = (kind, found, wordsOf) => ({ kind, more: found.length - 1, here: opening(mine, wordsOf(mine)), there: { ...older(found[0]), ...opening(found[0], wordsOf(found[0])) } });
  const findings = [];
  if (starts.length) findings.push(finding('start', starts, (mark) => mark.said));
  if (titles.length) {
    // The same older video for both: one pair of pictures, two sentences.
    if (starts.length && titles.includes(starts[0])) findings[0] = { ...findings[0], also: 'title' };
    else findings.push(finding('title', titles, (mark) => mark.screen));
  }
  return { findings, usual };
}

const place = (card) => ({ at: card.at, shot: card.shot, words: card.words });

/** Each card of this video that older ones show too; one shown in 5 or more of them is said as his style. */
function cardFindings(mine, olders) {
  const usual = [];
  const firsts = mine.cards.filter((card, i) => mine.cards.findIndex((c) => sameCard(c, card)) === i);
  const findings = firsts.flatMap((card) => {
    const found = olders.filter((o) => o.cards.some((c) => sameCard(card, c)));
    if (!found.length) return [];
    if (found.length >= SEEN.style) {
      usual.push({ kind: 'card', card: card.kind, count: found.length, words: card.words });
      return [];
    }
    const theirs = found[0].cards.find((c) => sameCard(card, c));
    return [{ kind: 'card', card: card.kind, more: found.length - 1, here: place(card), there: { ...older(found[0]), ...place(theirs) } }];
  });
  return { findings, usual };
}

/** The same picture in two different points of this video. Never left out, however usual the picture is. */
function twiceFindings(mine) {
  let groups = [];
  for (const card of mine.cards) {
    const at = groups.findIndex((points) => samePicture(points[0], card));
    if (at < 0) groups = [...groups, [card]];
    else if (!groups[at].some((c) => c.sceneId === card.sceneId)) groups = groups.map((points, i) => (i === at ? [...points, card] : points));
  }
  return groups.filter((points) => points.length > 1)
    .map((points) => ({ kind: 'twice', card: points[0].kind, times: points.length, here: place(points[0]), there: { contentId: mine.contentId, ...place(points[1]) } }));
}

/**
 * What `mine` shares with `olders` (newest first), most useful first: its opening, a repeat inside itself, then older cards.
 * `usual`: what was found in so many of them that it is no finding, so the screen can still say it.
 */
export function compare(mine, olders) {
  const starts = openingFindings(mine, olders);
  const cards = cardFindings(mine, olders);
  const all = [...starts.findings, ...twiceFindings(mine), ...cards.findings];
  return { findings: all.slice(0, SEEN.findings), moreRepeats: Math.max(0, all.length - SEEN.findings), usual: [...starts.usual, ...cards.usual] };
}
