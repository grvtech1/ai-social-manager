// The critic's re-hearing of a finished video (critic v2): the video's voice transcribed again (Whisper large-v3 on
// Kaggle, scripts/critic/recheck-kaggle.mjs), then each script line looked for in what was heard, in order. A line
// heard whole passes; a line mostly heard names the script words not heard and where they should have been, and a
// word not heard right at a cut is the sign of a word clipped there. The recogniser mishears Hinglish (and music
// under a voice makes it worse), so a line it could not read is judged by the sound itself: his voice where the line
// should be means "unclear: check by ear", silence there means the line is really missing. Pure: the script, the
// heard words, the cut times and the voice's 10 ms levels in; per line, what was heard out.
import { tokensOf } from '../edit/tokens.js';
import { scriptLines } from '../edit/lines.js';
import { chooseStory } from '../edit/choose.js';
import { findTellings } from '../edit/align.js';

const HEARD = 0.9; // of a line's words heard: the line is there
const PARTLY = 0.5; // under this: the recogniser did not hear the line
const CLIP_COVERAGE = 0.6; // a word missing at a cut counts as clipped only in a line mostly heard
const NEAR_CUT = 0.3; // s: a word not heard this close to a cut may have been clipped by it
const VOICED = 0.3; // of a span with his voice in it: the line is there, only not read
const MIN_SPAN = 0.5; // s: a span shorter than this cannot say whether a line is there

const r2 = (x) => Math.round(x * 100) / 100;

/** Where each script word of a telling sits on the clock: heard words their own time, the rest between them. */
function wordTimes(line, telling, tokenWords) {
  const at = line.tokens.map(() => null);
  for (const [li, wi] of telling.pairs) at[li] = { start: tokenWords[wi].s, end: tokenWords[wi].e, heard: true };
  let k = 0;
  while (k < at.length) {
    if (at[k]) { k += 1; continue; }
    let j = k;
    while (j < at.length && !at[j]) j += 1;
    const from = k ? at[k - 1].end : telling.start;
    const to = j < at.length ? at[j].start : telling.end;
    for (let i = k; i < j; i += 1) {
      const t = from + ((to - from) * (i - k + 0.5)) / (j - k);
      at[i] = { start: t, end: t, heard: false };
    }
    k = j;
  }
  return at;
}

/** The share of 10 ms windows over `gate` between two times (null without levels or a span). */
function voicedShare(levels, gate, t0, t1) {
  if (!levels?.length || !(t1 > t0)) return null;
  const i0 = Math.max(0, Math.floor(t0 * 100));
  const i1 = Math.min(levels.length, Math.ceil(t1 * 100));
  if (i1 <= i0) return null;
  let on = 0;
  for (let i = i0; i < i1; i += 1) if (levels[i] >= gate) on += 1;
  return on / (i1 - i0);
}

/**
 * { lines: [{ id, sceneId, text, status, coverage, start?, end?, missing: [{ word, at?, nearCut? }], voiced? }],
 * summary }. status: 'heard' | 'partly' (mostly heard) | 'unclear' (his voice is there, the recogniser could not read
 * it) | 'missing' (not heard and no voice where it should be) | 'not_heard' (no levels to tell) | 'left_out' (his
 * decision). scenes: the script's; words: heard words [{ text, start, end }] on the video's clock; cuts: where its
 * sound cuts (s); leftOut: line ids he left out; levels/gate: the voice's 10 ms levels (dB) and its speech gate.
 */
export function heardStory({ scenes, words, cuts = [], leftOut = [], levels = null, gate = -45 }) {
  const lines = scriptLines({ scenes });
  const tokenWords = words.flatMap((w) => tokensOf(w.text).map((t) => ({ t, s: w.start, e: w.end })));
  const story = chooseStory(lines, [{ id: 'final', words: tokenWords }]);
  const skipped = new Set(leftOut);
  // A word missing near a cut is clipped only if his voice runs right up to the cut (a cut in quiet clipped nothing:
  // the recogniser just missed the word). Without levels, every such word is named.
  const voiceAtCut = (c) => !levels?.length || (voicedShare(levels, gate, c - 0.03, c) ?? 1) > 0;
  const nearCut = (t) => cuts.find((c) => Math.abs(c - t) <= NEAR_CUT && voiceAtCut(c));
  const first = lines.map((line, i) => {
    const planned = story.lines[i];
    const base = { id: line.id, sceneId: line.sceneId, text: line.text };
    if (skipped.has(line.id)) return { ...base, status: 'left_out', coverage: 0, missing: [] };
    // Not found in order among what was heard: not heard (a word or two in common with its neighbours is chance).
    if (planned.status !== 'kept') return { ...base, status: 'not_heard', coverage: 0, missing: line.tokens.map((word) => ({ word })) };
    // The words of the place the line was found (a little either side), for the word-by-word detail.
    const near = tokenWords.filter((w) => w.s >= planned.start - 1 && w.e <= planned.end + 1);
    const telling = findTellings(line.tokens, near, { minCoverage: 0.3, max: 1, maxGap: 30 })[0] ?? null;
    if (!telling || telling.coverage < PARTLY) return { ...base, status: 'not_heard', coverage: telling?.coverage ?? 0, missing: line.tokens.map((word) => ({ word })) };
    const times = wordTimes(line, telling, near);
    const clipCheck = telling.coverage >= CLIP_COVERAGE;
    const missing = line.tokens.flatMap((word, k) => {
      if (times[k].heard) return [];
      const cut = clipCheck ? nearCut(times[k].start) : undefined;
      return [{ word, at: r2(times[k].start), ...(cut !== undefined ? { nearCut: r2(cut) } : {}) }];
    });
    return { ...base, status: telling.coverage >= HEARD ? 'heard' : 'partly', coverage: telling.coverage, start: r2(telling.start), end: r2(telling.end), missing };
  });
  // A line not heard: where it should be (between the lines heard either side, shared by letters with the other
  // unheard lines there), and whether his voice is in that span.
  const out = first.map((l, i) => {
    if (l.status !== 'not_heard') return l;
    let a = i;
    while (a > 0 && first[a - 1].start === undefined) a -= 1;
    let b = i;
    while (b + 1 < first.length && first[b + 1].start === undefined) b += 1;
    const from = a > 0 ? first[a - 1].end : 0;
    const to = b + 1 < first.length ? first[b + 1].start : (levels ? levels.length / 100 : from);
    const weights = first.slice(a, b + 1).map((x) => Math.max(1, x.text.length));
    const total = weights.reduce((s, w) => s + w, 0);
    const t0 = from + ((to - from) * weights.slice(0, i - a).reduce((s, w) => s + w, 0)) / total;
    const t1 = t0 + ((to - from) * weights[i - a]) / total;
    if (t1 - t0 < MIN_SPAN) return { ...l, span: [r2(t0), r2(t1)] }; // no room to tell: left as not heard
    const share = voicedShare(levels, gate, t0, t1);
    if (share === null) return l;
    return { ...l, status: share >= VOICED ? 'unclear' : 'missing', voiced: r2(share), span: [r2(t0), r2(t1)] };
  });
  const count = (s) => out.filter((l) => l.status === s).length;
  return {
    lines: out,
    summary: { lines: out.length, heard: count('heard'), partly: count('partly'), unclear: count('unclear'), missing: count('missing'), notHeard: count('not_heard'), leftOut: count('left_out'), nearCut: out.flatMap((l) => l.missing.filter((m) => m.nearCut !== undefined)).length },
  };
}
