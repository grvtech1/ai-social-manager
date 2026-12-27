// Pure: the captions while his clip or picture stands above him (over-piece.js `above`). He is in the lower part then, so they
// sit on the seam in one line, as in the app's own half picture. A caption that runs over the edge of such a stretch is
// divided there, at the word that is said; every word keeps its time, and none is lost.
import { chunkNarration, cueFitter, lineFitter, mergeShortCues } from './captions.js';
import { splitFrame } from './slides.js';

const AT_LEAST = 0.1; // seconds each part of a divided caption stays
const tokens = (text) => String(text).split(/\s+/).filter(Boolean);

/** The words of a caption with their times: as measured, else its time shared out by their length. */
function timedWords(cue) {
  const texts = tokens(cue.text);
  if (cue.wordTimes?.length === texts.length) return texts.map((text, i) => ({ text, start: cue.wordTimes[i].start, end: cue.wordTimes[i].end }));
  const share = texts.map((t) => t.length + 2);
  const each = (cue.end - cue.start) / (share.reduce((a, b) => a + b, 0) || 1);
  const at = (i) => cue.start + share.slice(0, i).reduce((a, b) => a + b, 0) * each;
  return texts.map((text, i) => ({ text, start: at(i), end: at(i + 1) }));
}

/** The stretch the second `t` lies in: one of `spans` (its number), or the time between two of them (null). */
function stretchAt(spans, t) {
  const n = spans.findIndex(([a, b]) => t >= a && t < b);
  if (n >= 0) return { n, from: spans[n][0], to: spans[n][1] };
  return { n: null, from: Math.max(-Infinity, ...spans.map(([, b]) => b).filter((b) => b <= t)), to: Math.min(Infinity, ...spans.map(([a]) => a).filter((a) => a > t)) };
}

const within = (t, from, to) => Math.min(Math.max(t, from), to);
/** `words` as one caption from `start` to `end`. */
const captionOf = (words, start, end, timed) => ({
  start, end, text: words.map((w) => w.text).join(' '), ...(timed ? { wordTimes: words.map((w) => ({ start: within(w.start, start, end), end: within(w.end, start, end) })) } : {}),
});

/**
 * One caption divided at the edges of the stretches: [{ n, cue }]. A word counts at its middle, held inside the caption's own
 * time: a caption he moved (captions.js moveShifted) can be over before its last word is said.
 */
function divided(cue, spans, chunksOf) {
  const groups = timedWords(cue).reduce((all, word) => {
    const stretch = stretchAt(spans, within((word.start + word.end) / 2, cue.start + AT_LEAST, cue.end - AT_LEAST));
    const last = all.at(-1);
    return last?.stretch.n === stretch.n && last.stretch.from === stretch.from ? [...all.slice(0, -1), { ...last, words: [...last.words, word] }] : [...all, { stretch, words: [word] }];
  }, []);
  const timed = Boolean(cue.wordTimes);
  return groups.flatMap(({ stretch: { n, from, to }, words }, g) => {
    const end = Math.min(to, groups[g + 1]?.words[0].start ?? cue.end);
    const start = Math.max(from, g ? Math.min(words[0].start, end - AT_LEAST) : cue.start);
    if (n === null) return [{ n, cue: { ...cue, wordTimes: undefined, ...captionOf(words, start, end, timed) } }];
    const lines = chunksOf(words.map((w) => w.text).join(' ')).map((line) => tokens(line).length);
    const firsts = lines.map((_, i) => lines.slice(0, i).reduce((a, b) => a + b, 0));
    const starts = firsts.map((first, i) => (i ? Math.min(words[first].start, end - AT_LEAST * (lines.length - i)) : start));
    return lines.map((count, i) => ({ n, cue: captionOf(words.slice(firsts[i], firsts[i] + count), starts[i], starts[i + 1] ?? end, timed) }));
  });
}

/** How the captions of these settings sit on the seam of the half picture with the clip on top: what seamCues takes. */
export function seamOf(settings) {
  const half = splitFrame(settings, 'clipTop');
  const c = { ...settings.production.captions, maxLines: half.captionMaxLines };
  const one = { ...settings, production: { ...settings.production, captions: c } };
  return {
    marginV: 1920 - half.captionBottom,
    chunksOf: (text) => chunkNarration(text, { maxWords: c.maxWordsPerChunk, maxCharsPerLine: c.maxCharsPerLine, maxLines: c.maxLines, fitsLine: lineFitter(one, half) }),
    fits: cueFitter(one, half, c.maxLines),
  };
}

/**
 * `cues` with those inside `spans` ([start, end) in seconds, in order) on the seam: `marginV` px from the bottom, one line each.
 * chunksOf(text) -> its lines of one row; fits(text): it is one row. The same list when there is no span.
 */
export function seamCues(cues, spans, { marginV, chunksOf, fits }) {
  if (!spans.length) return cues;
  const parts = cues.flatMap((cue) => (spans.some(([a, b]) => a < cue.end && b > cue.start) ? divided(cue, spans, chunksOf) : [{ n: null, cue }]));
  const runs = parts.reduce((all, part) => {
    const last = all.at(-1);
    return last && part.n !== null && last.n === part.n ? [...all.slice(0, -1), { ...last, cues: [...last.cues, part.cue] }] : [...all, { n: part.n, cues: [part.cue] }];
  }, []);
  return runs.flatMap((run) => (run.n === null ? run.cues : mergeShortCues(run.cues.map((cue) => ({ ...cue, marginV })), { fits })));
}
