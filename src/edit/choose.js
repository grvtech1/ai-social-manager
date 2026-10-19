// The story from his takes, line by line (review 104 by hand, now the app): for each script line the best telling
// across all takes; lines that follow each other in one take stay one piece, so the pause between them is his own;
// a line no take holds is "missing" and waits for his OK (a story line is never dropped without asking); the other
// tellings are left out with a reason (a retake not used, a false start); his slips and the sentences he added are cut
// out of the pieces. Pure: words in, a plan out. The sound decides the exact cut points later (cut.js).
import { findTellings } from './align.js';

// Fillers and restarts he says (Hinglish and English), as normalised tokens.
export const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'hmm', 'aa', 'aaa', 'ah', 'eh', 'matlab', 'basically', 'sorry', 'wait', 'dobara', 'retake', 'phirse', 'chalo', 'haan', 'acha', 'achha', 'ok', 'okay']);

const ELIGIBLE = 0.6; // a telling holding less of the line is not used
const MERGE_GAP = 3.0; // s: two lines this close in one take, in order, stay one piece
const FALSE_START_WINDOW = 8; // s: a partial telling this soon before a fuller one is a false start

/** A telling's own score, 0–1: how much of the line, whether it ends, how fluent, and a retake's small bonus. */
function scoreOf(t, line, words) {
  const lastHeard = t.pairs.some(([l]) => l === line.tokens.length - 1);
  const inserted = t.inserted.map((i) => words[i].t);
  const fillers = inserted.filter((w) => FILLERS.has(w)).length;
  let gaps = 0;
  for (let k = 1; k < t.pairs.length; k += 1) if (words[t.pairs[k][1]].s - words[t.pairs[k - 1][1]].e > 1.2) gaps += 1;
  const fluency = Math.max(0, 1 - 0.05 * (inserted.length - fillers) - 0.1 * fillers - 0.1 * gaps);
  return 0.6 * t.coverage + 0.15 * (lastHeard ? 1 : 0) + 0.2 * fluency + 0.05 * (t.retakeRank ?? 0);
}

/** Which inserted words inside a telling are a slip to cut: a repeat of a word next to it, a filler, or two or more in a row. */
function slipsOf(t, words) {
  const runs = [];
  const misheard = new Set(t.misheard ?? []);
  for (const i of t.inserted.filter((w) => !misheard.has(w))) {
    const last = runs[runs.length - 1];
    if (last && i === last[last.length - 1] + 1) last.push(i);
    else runs.push([i]);
  }
  const matched = new Set(t.pairs.map(([, w]) => w));
  return runs.filter((run) => {
    const near = [run[0] - 1, run[run.length - 1] + 1].filter((w) => matched.has(w)).map((w) => words[w].t);
    return run.length >= 2 || run.some((i) => FILLERS.has(words[i].t) || near.includes(words[i].t));
  });
}

/**
 * A repeat slip can be cut either way: "case ka case" is "case ka | case" or "case | ka case". The other way, when
 * the word after the slip (or before it) is the same word, kept: { start, end, text }, or null. The sound decides.
 */
function altOf(run, t, words) {
  const matched = new Set(t.pairs.map(([, w]) => w));
  const span = (ix) => ({ start: words[ix[0]].s, end: words[ix[ix.length - 1]].e, text: ix.map((w) => words[w].t).join(' ') });
  const next = run[run.length - 1] + 1;
  if (matched.has(next) && words[next].t === words[run[0]].t) return span([...run.slice(1), next]);
  const prev = run[0] - 1;
  if (prev >= 0 && matched.has(prev) && words[prev].t === words[run[run.length - 1]].t) return span([prev, ...run.slice(0, -1)]);
  return null;
}

/**
 * The plan: { lines: [{ id, sceneId, text, status: 'kept' | 'missing' | 'dropped', take?, start?, end?, coverage?, why }],
 * leftOut: [{ lineId, take, start, end, why }], pieces: [{ take, start, end, lineIds, cutouts: [{ start, end, text, why }] }] }.
 * lines: scriptLines(pkg); takes: [{ id, words: [{ t, s, e }] (tokens, in time order), exclude?: [{ from, to }] }];
 * drop: ids of lines he left out although a take holds them — never chosen ('dropped', with where its best telling
 * is, to play it), so a piece around one is cut in two and its words are never joined.
 */
export function chooseStory(lines, takes, { drop = new Set() } = {}) {
  const wordsOf = new Map(takes.map((t) => [t.id, t.words]));
  const excluded = (take, s, e) => (take.exclude ?? []).some((x) => s < x.to && e > x.from);
  // Every telling of every line, with its score; a later telling of a line in the same take ranks as a retake.
  const candidates = lines.map((line) => {
    // Down to 30 % of the line: such a part is never used (ELIGIBLE), but it shows a false start for what it is.
    const all = takes.flatMap((take) => findTellings(line.tokens, take.words, { minCoverage: 0.3 }).filter((t) => !excluded(take, t.start, t.end)).map((t) => ({ ...t, take: take.id })));
    for (const take of takes) {
      const own = all.filter((t) => t.take === take.id).sort((a, b) => a.start - b.start);
      own.forEach((t, k) => { t.retakeRank = own.length > 1 ? k / (own.length - 1) : 0; });
    }
    return all.map((t) => ({ ...t, score: scoreOf(t, line, wordsOf.get(t.take)) }));
  });
  const usable = candidates.map((c) => c.filter((t) => t.coverage >= ELIGIBLE));
  const eligible = usable.map((c, i) => (drop.has(lines[i].id) ? [] : c));
  // Best path over the lines: each line's telling score, plus a bonus for staying in one take in order.
  const link = (a, b) => {
    if (!a || !b || a.take !== b.take) return 0;
    if (b.start >= a.end - 0.05) return b.start - a.end <= MERGE_GAP ? 0.35 : 0.1;
    return -0.1;
  };
  const best = []; // per line: [{ score, from }] per eligible telling
  for (let k = 0; k < lines.length; k += 1) {
    const prevK = (() => { for (let j = k - 1; j >= 0; j -= 1) if (eligible[j].length) return j; return -1; })();
    best.push(eligible[k].map((t) => {
      if (prevK < 0) return { score: t.score, from: -1 };
      const adjacent = prevK === k - 1;
      let top = { score: -Infinity, from: -1 };
      eligible[prevK].forEach((p, pi) => {
        const s = best[prevK][pi].score + t.score + (adjacent ? link(p, t) : 0);
        if (s > top.score) top = { score: s, from: pi };
      });
      return top;
    }));
  }
  const chosen = new Array(lines.length).fill(null);
  let k = lines.length - 1;
  while (k >= 0 && !eligible[k].length) k -= 1;
  let pick = k >= 0 ? best[k].reduce((bi, b, i) => (b.score > best[k][bi].score ? i : bi), 0) : -1;
  while (k >= 0 && pick >= 0) {
    chosen[k] = eligible[k][pick];
    const from = best[k][pick].from;
    k -= 1;
    while (k >= 0 && !eligible[k].length) k -= 1;
    pick = from;
  }
  const planLines = lines.map((line, i) => {
    const t = chosen[i];
    // His drop: where the line was said best stays known (to play it, and to put it back).
    const best = drop.has(line.id) ? [...usable[i]].sort((a, b) => b.score - a.score)[0] : null;
    if (best) return { id: line.id, sceneId: line.sceneId, text: line.text, status: 'dropped', take: best.take, start: best.start, end: best.end, coverage: best.coverage, why: 'left out by you' };
    if (!t) {
      // Half the line or more said somewhere is worth naming; a word or two in common is chance.
      const partial = [...candidates[i]].sort((a, b) => b.coverage - a.coverage).find((c) => c.coverage >= 0.5);
      return { id: line.id, sceneId: line.sceneId, text: line.text, status: 'missing', why: partial ? `only part of it was said (${Math.round(partial.coverage * 100)}%, ${partial.take} at ${partial.start.toFixed(1)} s)` : 'not said in any take' };
    }
    return { id: line.id, sceneId: line.sceneId, text: line.text, status: 'kept', take: t.take, start: t.start, end: t.end, coverage: t.coverage, why: candidates[i].length > 1 ? `best of ${candidates[i].length} tellings` : 'the only telling' };
  });
  // Left out, with a reason: a partial telling just before a fuller one is a false start; the rest are retakes not used.
  const leftOut = [];
  // Words another kept line already uses are that line's ("Wahan pe ek" opens two lines): never a retake of this one.
  const usedBy = (t) => chosen.some((c, j) => c && c !== t && c.take === t.take && Math.min(c.end, t.end) - Math.max(c.start, t.start) > 0.5 * (t.end - t.start));
  lines.forEach((line, i) => {
    if (drop.has(line.id)) return; // his own choice, shown on the line itself
    for (const t of candidates[i]) {
      if (t === chosen[i] || usedBy(t)) continue;
      const fuller = candidates[i].find((o) => o !== t && o.take === t.take && o.start > t.end && o.start - t.end <= FALSE_START_WINDOW && o.coverage > t.coverage);
      // A small part with no fuller telling right after it is a chance overlap of a few words, not worth a line.
      if (fuller || t.coverage >= 0.5) leftOut.push({ lineId: line.id, take: t.take, start: t.start, end: t.end, why: fuller ? 'a false start' : 'a retake not used' });
    }
  });
  // Pieces: chosen tellings that follow each other in one take; what lies between or inside them that is not the
  // script (a sentence he added, a slip) is cut out.
  const pieces = [];
  chosen.forEach((t, i) => {
    if (!t) return;
    const words = wordsOf.get(t.take);
    const last = pieces[pieces.length - 1];
    const prevChosen = i > 0 ? chosen[i - 1] : null;
    const cutouts = slipsOf(t, words).map((run) => {
      const alt = altOf(run, t, words);
      return { start: words[run[0]].s, end: words[run[run.length - 1]].e, text: run.map((w) => words[w].t).join(' '), why: 'a slip', ...(alt ? { alt } : {}) };
    });
    if (last && prevChosen && last.take === t.take && t.start >= last.end - 0.05 && t.start - last.end <= MERGE_GAP) {
      // Words between two lines are added words, except where a line's own end or start was not heard: words that
      // close may be those, misheard (as many as the line is missing there).
      const prevMissing = lines[i - 1].tokens.length - 1 - Math.max(...prevChosen.pairs.map(([l]) => l));
      const nextMissing = Math.min(...t.pairs.map(([l]) => l));
      const all = words.filter((w) => w.s >= last.end && w.e <= t.start);
      // (More words missing than there are between: they may all be the lines' own, misheard; nothing is cut.)
      const between = all.slice(Math.max(0, prevMissing), Math.max(0, all.length - Math.max(0, nextMissing)));
      const added = between.length >= 2 || between.some((w) => FILLERS.has(w.t)) ? [{ start: between[0].s, end: between[between.length - 1].e, text: between.map((w) => w.t).join(' '), why: 'not in the script' }] : [];
      pieces[pieces.length - 1] = { ...last, end: t.end, lineIds: [...last.lineIds, lines[i].id], cutouts: [...last.cutouts, ...added, ...cutouts] };
    } else {
      pieces.push({ take: t.take, start: t.start, end: t.end, lineIds: [lines[i].id], cutouts });
    }
  });
  return { lines: planLines, leftOut, pieces };
}

/** chooseStory for takes given as transcripts: [{ id, words: [{ text, start, end }], exclude? }] (the app's saved words). */
export function chooseStoryFromTranscripts(lines, takes, tokensOf, opts = {}) {
  return chooseStory(lines, takes.map((take) => ({
    id: take.id,
    exclude: take.exclude ?? [],
    words: take.words.flatMap((w) => tokensOf(w.text).map((t) => ({ t, s: w.start, e: w.end }))),
  })), opts);
}
