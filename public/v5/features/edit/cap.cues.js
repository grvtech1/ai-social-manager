// The captions of the edit in time (pure): which words stand on screen together and when, in seconds of the video, for the picture over the player (clock.model.js
// videoTime turns its place in the recording into that). Where a caption ends is the one rule of the video too (cap.breaks.js); test/v5-cap-cues.test.js holds
// the rest to the render (src/media/captions.js pointCues).
import { breakWords, ENDS, evenLines, litTimes } from './cap.breaks.js';
import { seamCues } from './cap.rule.js';

const STAYS = 0.6; // seconds the last caption of a point stays up after its last word

export const wordsIn = (text) => String(text ?? '').split(/\s+/).filter(Boolean);
const textOf = (words) => words.map((w) => w.text).join(' ');
const pointOf = (id) => id.slice(0, id.lastIndexOf(':'));

/** The words on their lines, as the video lays them out; width(text) as the render counts it, at the full font size. */
export const linesOf = (words, width, room) => evenLines(words, { width, room });

/** What the rule of the breaks asks of this look (captionStyle()), as src/media/captions.js captionLimits. */
const limitsOf = ({ maxWords, lines, chars, size }, { width, room }) => ({ width, room, oneLine: Math.min(room, chars * size * 0.62), lines, maxWords });

/** The words of one point as the video groups them: [{ text, from, to }] in seconds of the finished video. */
export function captionGroups(words, look, letters) {
  const lit = litTimes(words.map(({ from, to, ...w }) => ({ ...w, start: from, end: to })));
  return breakWords(lit, limitsOf(look, letters)).map((group) => group.map(({ start, end, ends: _ends, ...w }) => ({ ...w, from: start, to: end })));
}

/** The words a sentence shows, each with its time in the finished video; the last one says that it `ends` there. The server names the times (on the recording) where they are not word for word as heard. */
function timed({ k, text, at: times }, spoken, clock) {
  const inVideo = (t) => {
    const n = Math.max(0, spoken.findLastIndex((w) => w.start <= t));
    const [w, next] = [spoken[n], spoken[n + 1]];
    return Math.min(clock.starts[w.i] + Math.max(0, t - w.start) / clock.rates[w.i], next ? clock.starts[next.i] : clock.ends[w.i]);
  };
  const texts = wordsIn(text);
  const step = spoken.length / texts.length; // 1, but in the moment after a cut, before the server has answered
  return texts.map((word, j) => {
    const [at, end] = times?.[j] ?? [spoken[Math.floor(j * step)].start, spoken[Math.min(spoken.length, Math.ceil((j + 1) * step)) - 1].end];
    return { text: word, k, from: inVideo(at), to: inVideo(end), ...(j === texts.length - 1 && !ENDS.test(word) ? { ends: true } : {}) };
  });
}

/** The same as the join's plan has them (src/content/caption-words.js shownWords): the video's own words and times, while the sentence still shows what they were made for.
 *  trial: the plan is of another cut than the text on the page (an opening he hears, openings.route.js): its words count. */
function planned({ k, id, text }, { shown, trial }) {
  const own = shown?.get(id);
  return (own?.text === text || (trial && own)) && own.words.length ? own.words.map(([word, from, to], j, all) => ({ text: word, k, from, to, ...(j === all.length - 1 && !ENDS.test(word) ? { ends: true } : {}) })) : null;
}

const AT_LEAST = 0.1; // seconds a caption stays, whatever moves
const READ = 0.4; // what a short caption keeps of its time when a neighbour comes into it

/** The words drawn inside their caption's new times, as the render does (src/edit/captions.js inside): in order, and each keeps a moment of its own. */
function inside(words, from, to) {
  const [t0, t1] = [words[0].from, words.at(-1).to];
  if (words.every((w, i) => w.from >= from && w.to > w.from && w.to <= to && (!i || w.from > words[i - 1].from))) return words;
  const own = [Math.max(from, t0), Math.min(to, t1)];
  const [a, b] = own[1] - own[0] >= (to - from) / 2 ? own : [from, to];
  const place = (t) => a + ((t - t0) * (b - a)) / (t1 - t0 || 1);
  const least = Math.min(0.02, (to - from) / words.length);
  return words.reduce((out, w, i) => {
    const at = Math.min(Math.max(place(w.from), i ? out[i - 1].from + least : from), to - (words.length - i) * least);
    return [...out, { ...w, from: at, to: Math.min(to, Math.max(place(w.to), at + least)) }];
  }, []);
}

/**
 * The sentences he moved, by the render's rule (src/edit/captions.js moveShifted): the caption on each side in the video gives way, so two are never
 * up together, and every word stays inside its caption.
 */
function moved(cues) {
  if (!cues.some((c) => c.by)) return cues;
  const kept = (c) => Math.max(AT_LEAST, Math.min(READ, c.to - c.from));
  const starts = cues.reduce((out, c, i) => [...out, Math.max(i ? out[i - 1] + kept(cues[i - 1]) : 0, c.from + (c.by ?? 0))], []);
  return cues.map(({ by = 0, ...cue }, i) => {
    const ranOn = i + 1 < cues.length && cue.to >= cues[i + 1].from - 0.001;
    const to = Math.max(ranOn ? starts[i + 1] : Math.min(cue.to + by, starts[i + 1] ?? Infinity), starts[i] + AT_LEAST);
    const words = by ? cue.words.map((w) => ({ ...w, from: Math.max(0, w.from + by), to: Math.max(0, w.to + by) })) : cue.words;
    return { ...cue, from: starts[i], to, words: inside(words, starts[i], to) };
  });
}

/**
 * [{ k, from, to, words: [{ text, k, from, to }] }]: every caption of the edit, in seconds of the video and in its order; after them, with no words, the sentences
 * without a caption (he hid it, or only a small word is left of the sentence). rows: captionRows(); look: captionStyle(); clock: clock.model.js; width(text), room: as linesOf.
 */
export function captionCues(doc, rows, look, { clock, width, room }) {
  const runs = rows.flatMap((r) => {
    const spoken = doc.lines[r.k].words.map((i) => doc.words[i]).filter((w) => typeof clock.starts[w.i] === 'number');
    const own = planned(r, clock);
    if (!spoken.length && !own) return [];
    const [from, to] = spoken.length ? [clock.starts[spoken[0].i], clock.ends[spoken.at(-1).i]] : [own[0].from, own.at(-1).to];
    // at: its own place in the video; `from` is that of its first word, and a word the video says twice stands at its first place (editor-plan.js)
    return [{ k: r.k, point: pointOf(r.id), by: r.hide ? 0 : (r.shift ?? 0) / 10, from, to, at: own?.[0].from ?? from, words: r.hide ? [] : own ?? (r.rest ? [] : timed(r, spoken, clock)) }];
  }).sort((a, b) => a.at - b.at).reduce((out, next) => {
    const last = out.at(-1);
    return last?.point === next.point && last.by === next.by && last.words.length && next.words.length ? [...out.slice(0, -1), { ...last, to: next.to, words: [...last.words, ...next.words] }] : [...out, next];
  }, []);
  const shown = runs.flatMap((run, i) => {
    const next = runs[i + 1];
    const more = runs.slice(i + 1).some((r) => r.point === run.point && r.words.length); // after a hidden sentence
    const goes = (last) => (more ? next.from : Math.min(last + STAYS, next?.from ?? Infinity));
    const groups = run.words.length ? captionGroups(run.words, look, { width, room }) : [];
    return groups.map((words, j) => ({ k: words[0].k, from: words[0].from, to: Math.max(words.at(-1).to, groups[j + 1]?.[0].from ?? goes(words.at(-1).to)), words, ...(run.by ? { by: run.by } : {}) }));
  });
  return [...moved(shown), ...runs.filter((r) => !r.words.length).map(({ k, from, to }) => ({ k, from, to, words: [] }))];
}

/**
 * The same captions while his clip or picture stands above him (spans: [[from, to, bottom, hold]], seconds of the video): divided where such a stretch begins and ends and put
 * between the two, `bottom` px down, by the video's own rule (cap.rule.js seamCues); marginV says so. look, width, room: as in captionCues.
 */
export function onSeam(cues, spans, { look, width, room }) {
  const shown = cues.filter((c) => c.words.length);
  const all = shown.flatMap((c) => c.words);
  const made = seamCues(shown.map(({ from, to, words }) => ({ start: from, end: to, text: textOf(words), wordTimes: words.map((w) => ({ start: w.from, end: w.to })) })), spans.map(([from, to, bottom, hold]) => [from, to, 1920 - bottom, hold]), {
    chunksOf: (words) => breakWords(words, limitsOf({ ...look, lines: 1 }, { width, room })), fits: (text) => width(text) <= room,
  });
  const { out } = made.reduce((so, { start, end, marginV, wordTimes }) => {
    const words = wordTimes.map((w, i) => ({ ...all[so.n + i], from: w.start, to: w.end }));
    return { n: so.n + words.length, out: [...so.out, { k: words[0].k, from: start, to: end, words, ...(marginV ? { marginV } : {}) }] };
  }, { n: 0, out: [] });
  // while the file comes in and goes none is shown, on a still player neither
  const bare = spans.flatMap(([from, to, , [first, last] = [0, 0]]) => [[from, from + first], [to - last, to]]).filter(([from, to]) => to > from);
  return [...out, ...cues.filter((c) => !c.words.length), ...bare.map(([from, to]) => ({ from, to, words: [] }))];
}

/** The caption at second t of the video; with `near`, between two sentences, the next one (or the last), so a still player shows one too. None in a sentence without a caption. */
export function cueAt(cues, t, { near = false } = {}) {
  const there = cues.filter((c) => t >= c.from && t < c.to);
  const full = cues.filter((c) => c.words.length);
  if (there.length || !near) return there.find((c) => c.words.length) ?? null;
  return full.find((c) => c.from >= t) ?? full.at(-1) ?? null;
}

/** The number of the word being said in a caption. */
export const wordAt = (cue, t) => Math.max(0, cue.words.findLastIndex((w) => w.from <= t));
