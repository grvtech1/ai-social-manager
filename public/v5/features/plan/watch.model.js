// UI3 "Before the voice is made", point 1: what "Watch the plan" plays. Pure: the plan's scenes and its voice in, the film out: every scene from its
// start to the next one's, and the words said in it cut into the short pieces a viewer reads, spread over the scene by their length.
import { WATCH } from '../../strings/en.plan-watch.js';

const MAX_LETTERS = 30; // one look: about five words, as the captions of a video are
const BREATH = /[.!?।,;:]$/; // he breathes here, so a piece may end here
const FULL_STOP = /[.!?।]$/;
const PAUSE = Object.freeze({ stop: 7, comma: 3 }); // how long a breath is, in letters
const PLAYS = new Set(['ready', 'changed', 'look', 'approved', 'working', 'locked']); // states with a plan to look at

const lettersOf = (words) => words.reduce((sum, w) => sum + w.length, 0) + Math.max(0, words.length - 1);

/** The words up to each breath. */
function clausesOf(words) {
  const out = [];
  let from = 0;
  words.forEach((w, i) => { if (BREATH.test(w) || i === words.length - 1) { out.push(words.slice(from, i + 1)); from = i + 1; } });
  return out;
}

/** A long clause in pieces of about the same length, so no word is left alone at its end. */
function piecesOf(clause) {
  const count = Math.ceil(lettersOf(clause) / MAX_LETTERS);
  const size = lettersOf(clause) / count;
  const out = Array.from({ length: count }, () => []);
  let before = 0;
  for (const word of clause) {
    out[Math.min(count - 1, Math.floor((before + word.length / 2) / size))].push(word);
    before += word.length + 1;
  }
  return out.filter((piece) => piece.length);
}

/** Two short clauses of one sentence are read together. */
const joined = (clauses) => clauses.reduce((out, clause) => {
  const last = out.at(-1);
  return last && !FULL_STOP.test(last.at(-1)) && lettersOf([...last, ...clause]) <= MAX_LETTERS ? [...out.slice(0, -1), [...last, ...clause]] : [...out, clause];
}, []);

const weightOf = (text) => text.length + (FULL_STOP.test(text) ? PAUSE.stop : BREATH.test(text) ? PAUSE.comma : 0);

/** The words of a line as they are shown while they are said: [{ text, at }], `at` in seconds from the start of the video. */
export function phrasesOf(line, start = 0, seconds = 0) {
  const words = String(line ?? '').split(/\s+/).filter(Boolean);
  if (!words.length) return Object.freeze([]);
  const texts = joined(clausesOf(words).flatMap(piecesOf)).map((piece) => piece.join(' '));
  const all = texts.reduce((sum, t) => sum + weightOf(t), 0);
  let before = 0;
  return Object.freeze(texts.map((text) => {
    const at = start + (seconds * before) / all;
    before += weightOf(text);
    return Object.freeze({ text, at });
  }));
}

/**
 * The plan as a film: { shots: [{ scene, start, end, phrases }], total, approx, sound (the voice's address, or ''), about (where its times come
 * from) }, or null when there is nothing to watch. `voice` = the storyboard answer's { url, matches }: it is played only when it speaks these
 * words at measured times, else the prints go on by the clock.
 */
export function filmOf(model, voice = null) {
  if (!model || !PLAYS.has(model.state) || !model.scenes.length) return null;
  const approx = model.scenes.some((s) => s.approx);
  const shots = model.scenes.map((scene, i) => {
    const next = model.scenes[i + 1];
    const start = i === 0 ? 0 : scene.start;
    const end = Math.max(start, next ? next.start : scene.start + scene.seconds);
    return Object.freeze({ scene, start, end, phrases: phrasesOf(scene.line, scene.start, scene.seconds) });
  });
  const total = shots.at(-1).end;
  if (!(total > 0)) return null;
  const sound = !approx && voice?.matches === true && voice.url ? voice.url : '';
  return Object.freeze({ shots: Object.freeze(shots), total, approx, sound, about: sound ? WATCH.voice : voice?.matches === false ? WATCH.older : WATCH.guess });
}

/** Where the film is at `t` seconds: { index, phrase } (phrase -1 = no words now). A scene with no time of its own is passed over. */
export function momentAt(film, t) {
  const index = Math.max(0, film.shots.findLastIndex((s) => s.start <= t));
  return { index, phrase: film.shots[index].phrases.findLastIndex((p) => p.at <= t) };
}

/** How much of each scene has been seen at `t`, in percent. */
export const seenAt = (film, t) => film.shots.map((s) => (t >= s.end ? 100 : t <= s.start ? 0 : Math.round(((t - s.start) / (s.end - s.start)) * 1000) / 10));
