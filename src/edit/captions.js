// Captions from what he said (Editor v2): each kept line shows the script's own words — his spelling of the
// Hinglish ("jhoothi", never the recogniser's "jhuthi"), his punctuation — each timed by the word he was heard
// saying in the joined clip. A script word the recogniser missed or misheard ("partner CJ" for "personal cheez")
// keeps the script's spelling and takes its time from the words around it. A word he cut is not shown: its line
// says so (`unsaid`, src/edit/cut-captions.js). Pure: the script, where each line landed and the joined clip's words
// in; per point, timed words out.
import { tokensOf } from './tokens.js';
import { sentences } from './lines.js';
import { findTellings } from './align.js';
import { LIT, onlyLeans } from '../../public/v5/features/edit/cap.breaks.js';

const r3 = (x) => Math.round(x * 1000) / 1000;

const END_MARK = /[.!?…।॥]+["'”’)\]]*$/u;
const SOFT_END = /[,;:–—-]+$/u;
const SOFT_START = /^(?:[,;:–—]|-(?!\d))+/u; // never the minus of a number

/** A sentence's words as written (punctuation stays on its word). */
export const scriptWordsOf = (text) => String(text).split(/\s+/).filter(Boolean);

/**
 * The words of a sentence still shown once `unsaid` ([{ at, word }], a word only while it still stands at its place)
 * are gone: the last word's end mark moves to the new last word, and nothing starts or ends on a comma or a dash.
 */
export function saidTexts(text, unsaid) {
  const all = scriptWordsOf(text);
  const gone = new Set((unsaid ?? []).filter((u) => all[u.at] === u.word).map((u) => u.at));
  if (!gone.size) return all;
  const kept = all.filter((_, i) => !gone.has(i));
  while (kept.length && gone.has(0) && !kept[0].replace(SOFT_START, '')) kept.shift();
  const first = gone.has(0) && kept.length ? [kept[0].replace(SOFT_START, ''), ...kept.slice(1)] : kept;
  if (!gone.has(all.length - 1)) return first;
  const body = first.slice(0, first.findLastIndex((w) => w.replace(SOFT_END, '')) + 1);
  if (!body.length) return body;
  const mark = all.at(-1).match(END_MARK)?.[0];
  const end = body.at(-1).replace(SOFT_END, '');
  return [...body.slice(0, -1), mark ? `${end.replace(END_MARK, '')}${mark}` : end];
}

/** Whether all that is left of a sentence he cut is a small word ("to."): the video says it, and it needs no caption. */
export const isRest = (text, unsaid) => Boolean(unsaid?.length) && onlyLeans(saidTexts(text, unsaid));

/** Which heard words say which words as written: { flat: [{ t, wi }], tokens: [{ t, s, e, hi }], pairs: [[flat, token]] }. */
export function lineUp(texts, heard) {
  const flat = texts.flatMap((text, wi) => tokensOf(text).map((t) => ({ t, wi })));
  const tokens = heard.flatMap((h, hi) => tokensOf(h.text).map((t) => ({ t, s: h.start, e: h.end, hi })));
  return { flat, tokens, pairs: pairsOf(flat.map((x) => x.t), tokens) };
}

/** Pairs of a line's words and heard ones: of the best telling, then of what stands before and after it, so that a word behind two he wrote another way is still the one he says. */
function pairsOf(line, tokens) {
  const pairs = line.length && tokens.length ? findTellings(line, tokens, { minCoverage: 0, max: 1, maxGap: 30 })[0]?.pairs : null;
  if (!pairs?.length) return [];
  const [[l0, w0], [l1, w1]] = [pairs[0], pairs.at(-1)];
  return [...pairsOf(line.slice(0, l0), tokens.slice(0, w0)), ...pairs, ...pairsOf(line.slice(l1 + 1), tokens.slice(w1 + 1)).map(([l, w]) => [l + l1 + 1, w + w1 + 1])];
}

/** The times of words said one after the other from `from` to `to`, each as long as its letters ask. */
function byLetters(texts, from, to) {
  const letters = texts.map((t) => Math.max(1, t.replace(/[^\p{L}\p{N}]/gu, '').length));
  const each = Math.max(0, to - from) / letters.reduce((sum, n) => sum + n, 0);
  return letters.reduce((out, n) => { const start = out.at(-1)?.end ?? from; return [...out, { start, end: start + n * each }]; }, []);
}

/**
 * One line's shown words timed: matched words take their heard word's time; the rest share the time between their
 * matched neighbours by letters (the line's own start and end at its edges), and where he said nothing in between that
 * the eye could follow, the neighbours' time too. Times never go back.
 */
function timeLine(text, line, heard) {
  const shown = saidTexts(text, line.unsaid).map((w) => ({ text: w }));
  const { flat, tokens, pairs } = lineUp(shown.map((w) => w.text), heard);
  const times = shown.map(() => null);
  for (const [li, wi] of pairs) {
    const w = flat[li].wi;
    const h = tokens[wi];
    times[w] = times[w] ? { start: Math.min(times[w].start, h.s), end: Math.max(times[w].end, h.e) } : { start: h.s, end: h.e };
  }
  const share = (i, j, from, to) => times.splice(i, j - i, ...byLetters(shown.slice(i, j).map((w) => w.text), from, to));
  // Shown words that took the same heard word ("AI generated" heard as "AI-generated") share its time, by letters.
  for (let i = 0; i < shown.length;) {
    let j = i + 1;
    while (times[i] && times[j]?.start === times[i].start && times[j].end === times[i].end) j += 1;
    if (j - i > 1) share(i, j, times[i].start, times[i].end);
    i = j;
  }
  // Unmatched words share the time between matched neighbours, by their letters; too short to be seen there, the neighbours give theirs.
  for (let k = 0; k < shown.length; k += 1) {
    if (times[k]) continue;
    const next = times.findIndex((t, n) => n > k && t);
    const j = next < 0 ? shown.length : next;
    const [from, to] = [k ? times[k - 1].end : line.start, next < 0 ? line.end : times[j].start];
    if (to - from >= LIT * (j - k)) share(k, j, from, to);
    else share(Math.max(0, k - 1), Math.min(shown.length, j + 1), k ? times[k - 1].start : from, next < 0 ? to : times[j].end);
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
 * When each word a sentence shows is said, as the captions of the video have it: [[start, end]] on the clock of `heard` (the
 * words he says in that sentence); null when that is simply one heard word after the other.
 */
export function shownTimes(text, heard) {
  if (!heard.length) return null;
  const times = timeLine(text, { start: heard[0].start, end: heard.at(-1).end }, heard);
  const asHeard = times.length === heard.length && times.every((w, i) => w.start === r3(heard[i].start) && w.end === r3(heard[i].end));
  return asHeard ? null : times.map((w) => [w.start, w.end]);
}

/**
 * Per point (in the script's order): the shown words of its kept lines, timed — [{ text, start, end }], or null for
 * a point with no kept line. scenes: [{ id, narration }]; lines: where each kept line landed in the joined clip
 * ([{ id ('scene:k'), sceneId, start, end }]); words: the joined clip's heard words ([{ text, start, end }]).
 */
export function heardCaptionWords({ scenes, lines, words }) {
  return timedLines({ scenes, lines, words }).map((point) => point && point.flatMap((l) => l.words));
}

/**
 * The same for the captions alone, where he changed what a sentence shows (a line's `caption`: { hide } or { text, unsaid },
 * src/content/caption-lines.js): per point { words, changed: [{ start, end, words }], shifted: [{ start, end, shift }] (the
 * sentences whose captions he moved) }, or null.
 */
export function onScreenWords({ scenes, lines, words }) {
  return timedLines({ scenes, lines, words, onScreen: true }).map((point) => point && {
    words: point.flatMap((l) => l.words),
    changed: point.filter((l) => l.changed).map(({ shift: _s, ...line }) => line),
    shifted: point.filter((l) => l.shift).map(({ start, end, shift }) => ({ start, end, shift })),
  });
}

/** Sentence by sentence, the words the captions show, timed in the joined clip: [{ id, words }], as onScreenWords and heardCaptionWords have them. */
export const shownLines = ({ scenes, lines, words }) => lines.map((l) => ({
  id: l.id, words: timedLines({ scenes: scenes.filter((s) => s.id === l.sceneId), lines: [l], words, onScreen: true }).flatMap((point) => point ?? []).flatMap((x) => x.words),
}));

/** What the captions show of words timed another way (what he was heard saying): the sentences he changed are put in their stretch. */
export const withChanged = (words, changed = []) => (changed.length
  ? [...words.filter((w) => !changed.some((c) => (w.start + w.end) / 2 >= c.start && (w.start + w.end) / 2 < c.end)), ...changed.flatMap((c) => c.words)].sort((a, b) => a.start - b.start)
  : words);

const hiddenIn = (changed = []) => changed.filter((c) => !c.words.length);

/**
 * The words piece by piece, in order: a new piece after a sentence whose caption he hid, and where a moved sentence starts or
 * ends (`moved`: its spans). No caption may hold words of two pieces, also when the sentence before has no full stop.
 */
export function besideHidden(words, changed, moved = []) {
  const hidden = hiddenIn(changed);
  const sideOf = (w) => {
    const mid = (w.start + w.end) / 2;
    return `${hidden.filter((c) => c.end <= mid).length}:${moved.findIndex((s) => mid >= s.start && mid < s.end)}`;
  };
  return words.reduce((pieces, w, i) => (i && sideOf(w) === sideOf(words[i - 1])
    ? [...pieces.slice(0, -1), [...pieces.at(-1), w]]
    : [...pieces, [w]]), []);
}

/** A caption stays up until the next one comes, but not into a sentence whose caption he hid: there it goes when that sentence starts. */
export function quietIn(cues, changed) {
  const hidden = hiddenIn(changed);
  if (!hidden.length) return cues;
  return cues.map((cue) => ({ ...cue, end: Math.min(cue.end, ...hidden.filter((c) => c.start > cue.start).map((c) => c.start)) }));
}

// ---- his "Earlier" and "Later" of a sentence ----
const AT_LEAST = 0.1; // seconds a caption stays, whatever moves
const READ = 0.4; // what a short caption keeps of its time when a neighbour comes into it
const ms = (x) => Math.round(x * 1000) / 1000;

/** Each caption that starts in a moved sentence says by how much; marked before short captions are joined, so none joins across. */
export function markShifts(cues, spans = []) {
  if (!spans.length) return cues;
  return cues.map((cue) => {
    const span = spans.find((s) => cue.start >= s.start - 0.05 && cue.start < s.end);
    return span ? { ...cue, shift: span.shift } : cue;
  });
}

/** Word times drawn inside their caption's new times: in order, and each word keeps a moment of its own. */
function inside(times, from, to) {
  const [t0, t1] = [times[0].start, times.at(-1).end];
  if (times.every((w, i) => w.start >= from && w.end > w.start && w.end <= to && (!i || w.start > times[i - 1].start))) return times;
  const own = [Math.max(from, t0), Math.min(to, t1)];
  const [a, b] = own[1] - own[0] >= (to - from) / 2 ? own : [from, to];
  const at = (t) => a + ((t - t0) * (b - a)) / (t1 - t0 || 1);
  const least = Math.min(0.02, (to - from) / times.length);
  return times.reduce((out, w, i) => {
    const start = ms(Math.min(Math.max(at(w.start), i ? out[i - 1].start + least : from), to - (times.length - i) * least));
    return [...out, { start, end: ms(Math.min(to, Math.max(at(w.end), start + least))) }];
  }, []);
}

/** The point a caption belongs to: by where its words were said, before any "Earlier" or "Later". */
export const pointAt = (timings, cue) => {
  const at = cue.unmoved ?? cue.start;
  return timings.findIndex((sc) => at >= sc.start && at < sc.end);
};

/**
 * The marked captions moved in time. The captions on each side give way: one that ran up to the next still does, so two are never
 * on screen together and none is left blank between them. cues: the whole video's, in order.
 */
export function moveShifted(cues) {
  if (!cues.some((c) => c.shift)) return cues;
  const by = (cue) => (cue.shift ?? 0) / 10;
  const kept = (cue) => Math.max(AT_LEAST, Math.min(READ, cue.end - cue.start));
  const starts = cues.reduce((out, cue, i) => [...out, ms(Math.max(i ? out.at(-1) + kept(cues[i - 1]) : 0, cue.start + by(cue)))], []);
  return cues.map((cue, i) => {
    const { shift: _s, wordTimes, ...rest } = cue;
    const next = cues[i + 1];
    const ranOn = next && cue.end >= next.start - 0.001;
    const end = ranOn ? starts[i + 1] : Math.min(cue.end + by(cue), starts[i + 1] ?? Infinity);
    const times = wordTimes && (cue.shift ? wordTimes.map((w) => ({ start: ms(Math.max(0, w.start + by(cue))), end: ms(Math.max(0, w.end + by(cue))) })) : wordTimes);
    const to = ms(Math.max(end, starts[i] + AT_LEAST));
    const moved = starts[i] === cue.start ? {} : { unmoved: cue.start };
    return { ...rest, ...moved, start: starts[i], end: to, ...(times?.length ? { wordTimes: inside(times, starts[i], to) } : {}) };
  });
}

/** The last word of a sentence says that it ends there when no mark does: the next sentence starts a caption of its own. */
const closed = (words) => (words.length && !END_MARK.test(words.at(-1).text) ? [...words.slice(0, -1), { ...words.at(-1), ends: true }] : words);

function timedLines({ scenes, lines, words, onScreen = false }) {
  return scenes.map((scene) => {
    const said = sentences(scene.narration);
    const kept = lines.filter((l) => l.sceneId === scene.id);
    if (!kept.length) return null;
    return kept.flatMap((l) => {
      const k = Number(String(l.id).split(':').pop()) - 1;
      const caption = onScreen ? l.caption : null;
      const text = caption?.text ?? said[k];
      if (!text) return [];
      const heard = words.filter((w) => w.start >= l.start - 0.05 && w.start <= l.end + 0.05);
      const shown = caption?.hide ? [] : closed(timeLine(text, caption ? { ...l, unsaid: caption.unsaid } : l, heard));
      return [{ start: l.start, end: l.end, words: shown, changed: Boolean(caption), ...(onScreen && l.shift ? { shift: l.shift } : {}) }];
    });
  });
}
