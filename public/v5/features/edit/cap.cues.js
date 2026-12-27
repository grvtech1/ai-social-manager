// The captions of the edit in time (pure): which words stand on screen together and when, in seconds of the video, for the picture over the player (clock.model.js
// videoTime turns its place in the recording into that). The rules are the render's own (src/media/captions.js chunkNarration, wordTimedCues, mergeShortCues,
// wrapText); test/v5-cap-cues.test.js holds these to them.
import { seamCues } from './cap.rule.js';

const ENDS = /[.!?…]["'’)]*$/;
const PART = /[:;,]$/;
const READABLE = 0.8; // seconds: a caption shorter than this takes a neighbour along
const CLOSE = 0.3; // seconds between two captions that may be joined
const STAYS = 0.6; // seconds the last caption of a point stays up after its last word

export const wordsIn = (text) => String(text ?? '').split(/\s+/).filter(Boolean);
const textOf = (words) => words.map((w) => w.text).join(' ');
const ends = (w) => ENDS.test(w.text);
const pointOf = (id) => id.slice(0, id.lastIndexOf(':'));

/** The words in lines no wider than the room; width(text) as the render counts it, at the full font size. */
export const linesOf = (words, width, room) => words.reduce((out, w) => {
  const last = out.at(-1);
  return last && width(textOf([...last, w])) <= room ? [...out.slice(0, -1), [...last, w]] : [...out, [w]];
}, []);

/** Groups of a few words that stand on one line. A sentence's last word never comes alone when the one before it can come along. */
function parts(words, most, inLine) {
  const closed = (group) => ends(group.at(-1)) || (group.length >= 2 && PART.test(group.at(-1).text));
  const groups = words.reduce((out, w) => {
    const last = out.at(-1);
    const joins = last && !closed(last) && last.length < most + (ends(w) ? 1 : 0) && inLine(textOf([...last, w]));
    return joins ? [...out.slice(0, -1), [...last, w]] : [...out, [w]];
  }, []);
  return groups.reduce((out, group) => {
    const before = out.at(-1);
    const alone = group.length === 1 && ends(group[0]) && before?.length >= 2 && !ends(before.at(-1)) && !PART.test(before.at(-1).text);
    const pair = alone && [before.at(-1), group[0]];
    return pair && inLine(textOf(pair)) ? [...out.slice(0, -1), before.slice(0, -1), pair] : [...out, group];
  }, []);
}

/** Captions too short to read take the next one along, or join the one before. */
function readable(cues, inBlock) {
  const short = (c) => c.to - c.from < READABLE;
  const can = (a, b) => b.from - a.to <= CLOSE && inBlock([...a.words, ...b.words]);
  const join = (a, b) => ({ ...a, to: Math.max(a.to, b.to), words: [...a.words, ...b.words] });
  const settled = (out) => (out.length > 1 && short(out.at(-1)) && can(out.at(-2), out.at(-1)) ? [...out.slice(0, -2), join(out.at(-2), out.at(-1))] : out);
  return settled(cues.reduce((out, cue) => {
    const last = out.at(-1);
    return last && short(last) && can(last, cue) ? [...out.slice(0, -1), join(last, cue)] : [...settled(out), cue];
  }, []));
}

/** text -> whether it stands on one line, as the video keeps its captions to one whenever it can. */
const oneLine = ({ chars, size }, width, room) => (text) => width(text) <= Math.min(room, chars * size * 0.62);

/** The words of one point as the video groups them. words: [{ text, from, to }] in seconds of the finished video; until: when its last caption goes at the latest. */
export function captionGroups(words, { maxWords, lines, chars, size }, { width, room, until = Infinity }) {
  const inLine = oneLine({ chars, size }, width, room);
  const inBlock = (list) => { const wrapped = linesOf(list, width, room); return wrapped.length <= lines && wrapped.every((l) => width(textOf(l)) <= room); };
  const groups = parts(words, maxWords, inLine);
  const cues = groups.map((ws, i) => ({ words: ws, from: ws[0].from, to: Math.max(ws.at(-1).to, groups[i + 1]?.[0].from ?? until) }));
  return readable(cues, inBlock).map((c) => c.words);
}

/** The words a sentence shows, each with its time in the finished video. The server names the times (on the recording) where they are not word for word as heard. */
function timed({ k, text, at: times }, spoken, clock) {
  const inVideo = (t) => {
    const n = Math.max(0, spoken.findLastIndex((w) => w.start <= t));
    const next = spoken[n + 1];
    return Math.min(clock.starts[spoken[n].i] + Math.max(0, t - spoken[n].start) / clock.rates[spoken[n].i], next ? clock.starts[next.i] : Infinity);
  };
  const texts = wordsIn(text);
  const step = spoken.length / texts.length; // 1, but in the moment after a cut, before the server has answered
  return texts.map((word, j) => {
    const [at, end] = times?.[j] ?? [spoken[Math.floor(j * step)].start, spoken[Math.min(spoken.length, Math.ceil((j + 1) * step)) - 1].end];
    return { text: word, k, from: inVideo(at), to: inVideo(end) };
  });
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
 * whose caption he hid. rows: captionRows(); look: captionStyle(); clock: videoClock(); width(text), room: as linesOf.
 */
export function captionCues(doc, rows, look, { clock, width, room }) {
  const runs = rows.flatMap((r) => {
    const spoken = doc.lines[r.k].words.map((i) => doc.words[i]).filter((w) => w.kept);
    if (!spoken.length) return [];
    const last = spoken.at(-1);
    return [{ k: r.k, point: pointOf(r.id), by: r.hide ? 0 : (r.shift ?? 0) / 10, from: clock.starts[spoken[0].i], to: clock.starts[last.i] + (last.end - last.start) / clock.rates[last.i], words: r.hide ? [] : timed(r, spoken, clock) }];
  }).reduce((out, next) => {
    const last = out.at(-1);
    return last?.point === next.point && last.by === next.by && last.words.length && next.words.length ? [...out.slice(0, -1), { ...last, to: next.to, words: [...last.words, ...next.words] }] : [...out, next];
  }, []);
  const shown = runs.flatMap((run, i) => {
    const next = runs[i + 1];
    const more = runs.slice(i + 1).some((r) => r.point === run.point && r.words.length); // after a hidden sentence
    const goes = (last) => (more ? next.from : Math.min(last + STAYS, next?.from ?? Infinity));
    const groups = run.words.length ? captionGroups(run.words, look, { width, room, until: goes(run.words.at(-1).to) }) : [];
    return groups.map((words, j) => ({ k: words[0].k, from: words[0].from, to: Math.max(words.at(-1).to, groups[j + 1]?.[0].from ?? goes(run.to)), words, ...(run.by ? { by: run.by } : {}) }));
  });
  return [...moved(shown), ...runs.filter((r) => !r.words.length).map(({ k, from, to }) => ({ k, from, to, words: [] }))];
}

/**
 * The same captions while his clip or picture stands above him (spans: [[from, to]] in seconds of the video): divided where such a stretch begins and ends and put on the seam
 * between the two, `bottom` px down, by the video's own rule (cap.rule.js seamCues); marginV says so. look, width, room: as in captionCues.
 */
export function onSeam(cues, spans, { bottom, look, width, room }) {
  const shown = cues.filter((c) => c.words.length);
  const all = shown.flatMap((c) => c.words);
  const inLine = oneLine(look, width, room);
  const made = seamCues(shown.map(({ from, to, words }) => ({ start: from, end: to, text: textOf(words), wordTimes: words.map((w) => ({ start: w.from, end: w.to })) })), spans, {
    marginV: 1920 - bottom, chunksOf: (text) => parts(wordsIn(text).map((word) => ({ text: word })), look.maxWords, inLine).map(textOf), fits: (text) => width(text) <= room,
  });
  const { out } = made.reduce((so, { start, end, marginV, wordTimes }) => {
    const words = wordTimes.map((w, i) => ({ ...all[so.n + i], from: w.start, to: w.end }));
    return { n: so.n + words.length, out: [...so.out, { k: words[0].k, from: start, to: end, words, ...(marginV ? { marginV } : {}) }] };
  }, { n: 0, out: [] });
  return [...out, ...cues.filter((c) => !c.words.length)];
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
