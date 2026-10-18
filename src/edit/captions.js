// Captions from what he said (Editor v2): each kept line shows the script's own words — his spelling of the
// Hinglish ("jhoothi", never the recogniser's "jhuthi"), his punctuation — each timed by the word he was heard
// saying in the joined clip. A script word the recogniser missed or misheard ("partner CJ" for "personal cheez")
// keeps the script's spelling and takes its time from the words around it. Pure: the script, where each line
// landed and the joined clip's words in; per point, timed words out.
import { tokensOf } from './tokens.js';
import { sentences } from './lines.js';
import { findTellings } from './align.js';

const r3 = (x) => Math.round(x * 1000) / 1000;

/** A sentence's words as shown (punctuation stays on its word), each with its matching tokens (maybe none). */
const shownWords = (text) => String(text).split(/\s+/).filter(Boolean).map((w) => ({ text: w, tokens: tokensOf(w) }));

/**
 * One line's shown words timed: matched words take their heard word's time; the rest share the time between their
 * matched neighbours by letters (the line's own start and end at its edges). Times never go back.
 */
function timeLine(text, line, heard) {
  const shown = shownWords(text);
  const flat = shown.flatMap((w, wi) => w.tokens.map((t) => ({ t, wi })));
  const tokenWords = heard.flatMap((h, hi) => tokensOf(h.text).map((t) => ({ t, s: h.start, e: h.end, hi })));
  const best = flat.length && tokenWords.length ? findTellings(flat.map((x) => x.t), tokenWords, { minCoverage: 0, max: 1, maxGap: 30 })[0] : null;
  const times = shown.map(() => null);
  for (const [li, wi] of best?.pairs ?? []) {
    const w = flat[li].wi;
    const h = tokenWords[wi];
    times[w] = times[w] ? { start: Math.min(times[w].start, h.s), end: Math.max(times[w].end, h.e) } : { start: h.s, end: h.e };
  }
  // Unmatched words share the time between matched neighbours, by their letters.
  let k = 0;
  while (k < shown.length) {
    if (times[k]) { k += 1; continue; }
    let j = k;
    while (j < shown.length && !times[j]) j += 1;
    const from = k ? times[k - 1].end : line.start;
    const to = j < shown.length ? times[j].start : line.end;
    const letters = shown.slice(k, j).map((w) => Math.max(1, w.text.replace(/[^\p{L}\p{N}]/gu, '').length));
    const total = letters.reduce((a, b) => a + b, 0);
    let t = from;
    for (let i = k; i < j; i += 1) {
      const d = (Math.max(0, to - from) * letters[i - k]) / total;
      times[i] = { start: t, end: t + d };
      t += d;
    }
    k = j;
  }
  // Shown words that took the same heard word ("AI generated" heard as "AI-generated") share its time, by letters.
  for (let i = 0; i < shown.length;) {
    let j = i + 1;
    while (j < shown.length && times[j].start === times[i].start && times[j].end === times[i].end) j += 1;
    if (j - i > 1) {
      const { start: s0, end: e0 } = times[i];
      const letters = shown.slice(i, j).map((w) => Math.max(1, w.text.replace(/[^\p{L}\p{N}]/gu, '').length));
      const total = letters.reduce((x, y) => x + y, 0);
      let t = s0;
      for (let m = i; m < j; m += 1) {
        const d = ((e0 - s0) * letters[m - i]) / total;
        times[m] = { start: t, end: t + d };
        t += d;
      }
    }
    i = j;
  }
  // A word never starts before the one before it ends.
  let last = line.start;
  return shown.map((w, i) => {
    const start = Math.max(last, Math.min(times[i].start, line.end));
    const end = Math.max(start, Math.min(times[i].end, line.end));
    last = end;
    return { text: w.text, start: r3(start), end: r3(end) };
  });
}

/**
 * Per point (in the script's order): the shown words of its kept lines, timed — [{ text, start, end }], or null for
 * a point with no kept line. scenes: [{ id, narration }]; lines: where each kept line landed in the joined clip
 * ([{ id ('scene:k'), sceneId, start, end }]); words: the joined clip's heard words ([{ text, start, end }]).
 */
export function heardCaptionWords({ scenes, lines, words }) {
  return scenes.map((scene) => {
    const said = sentences(scene.narration);
    const kept = lines.filter((l) => l.sceneId === scene.id);
    if (!kept.length) return null;
    return kept.flatMap((l) => {
      const k = Number(String(l.id).split(':').pop()) - 1;
      const text = said[k];
      if (!text) return [];
      const heard = words.filter((w) => w.start >= l.start - 0.05 && w.start <= l.end + 0.05);
      return timeLine(text, l, heard);
    });
  });
}
