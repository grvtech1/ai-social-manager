// The captions of the edit in time (pure): which words stand on screen together and when, on the clock of the recording, for the picture over the player. The rules
// are the render's own (src/media/captions.js chunkNarration, wordTimedCues, mergeShortCues, wrapText); test/v5-cap-cues.test.js holds these to them.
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

/** The words of one point as the video groups them. words: [{ text, from, to }] in seconds of the finished video; until: when its last caption goes at the latest. */
export function captionGroups(words, { maxWords, lines, chars, size }, { width, room, until = Infinity }) {
  const inLine = (text) => width(text) <= Math.min(room, chars * size * 0.62);
  const inBlock = (list) => { const wrapped = linesOf(list, width, room); return wrapped.length <= lines && wrapped.every((l) => width(textOf(l)) <= room); };
  const groups = parts(words, maxWords, inLine);
  const cues = groups.map((ws, i) => ({ words: ws, from: ws[0].from, to: Math.max(ws.at(-1).to, groups[i + 1]?.[0].from ?? until) }));
  return readable(cues, inBlock).map((c) => c.words);
}

/** The words a sentence shows, each with its time on the recording (at, end) and in the finished video (from, to). The server names the times where they are not word for word as heard. */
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
    return { text: word, k, at, end, from: inVideo(at), to: inVideo(end) };
  });
}

const AT_LEAST = 0.1; // seconds a caption stays, whatever moves
const READ = 0.4; // what a short caption keeps of its time when a neighbour comes into it

/** The words drawn inside their caption's new times, as the render does (src/edit/captions.js inside): in order, and each keeps a moment of its own. */
function inside(words, from, to) {
  const [t0, t1] = [words[0].at, words.at(-1).end];
  if (words.every((w, i) => w.at >= from && w.end > w.at && w.end <= to && (!i || w.at > words[i - 1].at))) return words;
  const own = [Math.max(from, t0), Math.min(to, t1)];
  const [a, b] = own[1] - own[0] >= (to - from) / 2 ? own : [from, to];
  const place = (t) => a + ((t - t0) * (b - a)) / (t1 - t0 || 1);
  const least = Math.min(0.02, (to - from) / words.length);
  return words.reduce((out, w, i) => {
    const at = Math.min(Math.max(place(w.at), i ? out[i - 1].at + least : from), to - (words.length - i) * least);
    return [...out, { ...w, at, end: Math.min(to, Math.max(place(w.end), at + least)) }];
  }, []);
}

/**
 * The sentences he moved, by the render's rule (src/edit/captions.js moveShifted): the caption on each side gives way, so two are never
 * up together, and every word stays inside its caption. A caption from another place in the recording (its sentence was moved in the video) is no neighbour.
 */
function moved(cues) {
  if (!cues.some((c) => c.by)) return cues;
  const follows = (i) => i > 0 && i < cues.length && cues[i].from >= cues[i - 1].from;
  const kept = (c) => Math.max(AT_LEAST, Math.min(READ, c.to - c.from));
  const starts = cues.reduce((out, c, i) => [...out, Math.max(follows(i) ? out[i - 1] + kept(cues[i - 1]) : 0, c.from + (c.by ?? 0))], []);
  return cues.map(({ by = 0, ...cue }, i) => {
    const next = follows(i + 1) ? cues[i + 1] : null;
    const ranOn = next && cue.to >= next.from - 0.001;
    const goes = ranOn ? starts[i + 1] : Math.min(cue.to + by, next ? starts[i + 1] : Infinity);
    const to = Math.max(goes, starts[i] + AT_LEAST);
    const words = by ? cue.words.map((w) => ({ ...w, at: Math.max(0, w.at + by), end: Math.max(0, w.end + by) })) : cue.words;
    return { ...cue, from: starts[i], to, words: words.length ? inside(words, starts[i], to) : words };
  });
}

/**
 * [{ k, from, to, words: [{ text, k, at }] }]: every caption of the edit, in order, on the clock of the recording; one with no words = a sentence whose caption he hid.
 * rows: captionRows(); look: captionStyle(); clock: outputClock(); width(text), room: as linesOf.
 */
export function captionCues(doc, rows, look, { clock, width, room }) {
  const runs = rows.flatMap((r) => {
    const spoken = doc.lines[r.k].words.map((i) => doc.words[i]).filter((w) => w.kept);
    if (!spoken.length) return [];
    // His move is in seconds of the video; a sentence played faster takes more of the recording for it.
    const by = r.hide ? 0 : ((r.shift ?? 0) / 10) * clock.rates[spoken[0].i];
    return [{ k: r.k, point: pointOf(r.id), by, at: spoken[0].start, end: spoken.at(-1).end, from: clock.starts[spoken[0].i], words: r.hide ? [] : timed(r, spoken, clock) }];
  }).reduce((out, next) => {
    const last = out.at(-1);
    return last?.point === next.point && last.by === next.by && last.words.length && next.words.length ? [...out.slice(0, -1), { ...last, end: next.end, words: [...last.words, ...next.words] }] : [...out, next];
  }, []);
  return moved(runs.flatMap((run, i) => {
    if (!run.words.length) return [{ k: run.k, from: run.at, to: run.end, words: [] }];
    const next = runs[i + 1];
    const more = runs.slice(i + 1).some((r) => r.point === run.point && r.words.length); // after a hidden sentence
    const goes = (last, start) => (more ? start : Math.min(last + STAYS, start ?? Infinity));
    const groups = captionGroups(run.words, look, { width, room, until: goes(run.words.at(-1).to, next?.from) });
    return groups.map((words, j) => ({ k: words[0].k, from: words[0].at, to: Math.max(words.at(-1).end, groups[j + 1]?.[0].at ?? goes(run.end, next?.at)), words, ...(run.by ? { by: run.by } : {}) }));
  }));
}

/** The caption at time t; with `near`, between two sentences, the next one (or the last), so a still player shows one too. None in a sentence without a caption. */
export function cueAt(cues, t, { near = false } = {}) {
  const there = cues.find((c) => t >= c.from && t < c.to);
  if (there) return there.words.length ? there : null;
  const full = near ? cues.filter((c) => c.words.length) : [];
  return full.find((c) => c.from >= t) ?? full.at(-1) ?? null;
}

/** The number of the word being said in a caption. */
export const wordAt = (cue, t) => Math.max(0, cue.words.findLastIndex((w) => w.at <= t));
