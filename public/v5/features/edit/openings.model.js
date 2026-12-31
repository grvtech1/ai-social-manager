// "Try another opening" on the Edit screen (pure): the server's answer (GET .../editor/openings) as the strips he sees, and the seconds of an opening that the
// page's own player plays. `clock` is the opening's own plan as the screen's clock (plan.model.js planClock).
import { OPENINGS as O } from '../../strings/en.openings.js';

export const HEAR = 6; // s heard of an opening
const BESIDE = 2.5; // s heard on each side of the place a sentence leaves
const ROOM = 0.15; // s around the first and the last word
const LONG = 16; // words of a sentence that stand on a strip

/** From the first word that starts at `from` or later to the last one that is over at `to`: { from, to } in seconds of that video. */
function onWords({ starts, ends, end }, from, to) {
  const [first, last] = [starts, ends].map((list) => list.filter((t) => t !== null).sort((a, b) => a - b));
  const [a, b] = [first.find((t) => t >= from), last.findLast((t) => t <= to)];
  if (a === undefined || b === undefined || b <= a) return { from: Math.max(0, from), to: Math.min(end, to) };
  return { from: from <= 0 ? 0 : Math.max(last.findLast((t) => t <= a) ?? 0, a - ROOM), to: b === last.at(-1) ? end : Math.min(first.find((t) => t >= b) ?? end, b + ROOM) };
}
/** `until`: the second the next sentence starts in a video without the greeting: he hears past that join, however long the first sentence is. */
export const firstSeconds = (clock, until = null) => onWords(clock, 0, Math.max(HEAR, (until ?? 0) + BESIDE));
export const placeLeft = (clock, left) => onWords(clock, left - BESIDE, left + BESIDE);

/** What the video plays from its second a to its second b, as parts for the player (play.model.js). */
export const partsBetween = (pieces, a, b) => pieces.map(({ lead = 0, tail = 0, ...p }) => {
  const over = p.at + (p.to - p.from + tail) / p.rate;
  return { ...p, from: Math.max(p.from, p.from + (a - p.at) * p.rate), to: Math.min(p.to, p.from + (b - p.at) * p.rate), at: Math.max(p.at, a),
    ...(lead && a <= p.at - lead / p.rate ? { lead } : {}), ...(tail && b >= over ? { tail } : {}) };
}).filter((p) => p.to > p.from);

const cut = (words) => { const list = words.split(/\s+/); return list.length > LONG ? `${list.slice(0, LONG).join(' ').replace(/[.,;:!?।]+$/, '')}…` : words; };
const adviceOf = ({ advice }) => O.advice[Object.keys(O.advice).find((code) => advice.includes(code))] ?? ''; // one line: the one that matters most

const ORDER = ['asis', 'own', 'result', 'straight'];
/** The opening as he would take it: with "Skip the greeting too" ticked (`skip`), the video without the greeting, where that can be. */
export function chosenOf(o, skip) {
  const g = o?.greeting;
  return skip && g?.command ? { ...o, command: g.command, plan: g.plan, left: g.left, until: g.until } : o;
}

/** [{ key, name, words, how, advice, use: it can be taken, place: a sentence leaves its old place, skip: the greeting can be left out too }]: the one in use, his own choice, then what was found. */
export const stripsOf = ({ openings }, skip = false) => openings.toSorted((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key)).map((o) => {
  const g = o.greeting;
  return {
    key: o.key, name: O.name[o.key], words: cut(o.words), how: O.how[o.why ?? o.key] ?? '', advice: adviceOf(o), use: Boolean(o.command), place: typeof chosenOf(o, skip).left === 'number',
    ...(g ? { skip: { on: skip && Boolean(g.command), words: cut(g.words), why: g.why ?? '' } } : {}),
  };
});

/** An opening after another answer about it: what was known stays (each answer brings the plan that was asked for, and no other). */
export function withAnswer(old, sent) {
  const made = sent.plan ? sent : { ...sent, plan: old.plan, left: old.left };
  return { ...made, ...(sent.greeting?.plan || sent.greeting?.why ? {} : { greeting: old.greeting }) };
}

/** The one black button, by its name: hear the other opening, then use the one he heard last (`last`). */
export function blackOf(strips, last) {
  const others = strips.filter((x) => x.use);
  if (others.some((x) => x.key === last)) return `use:${last}`;
  return others.length ? `hear:${(others.find((x) => x.skip?.on) ?? others[0]).key}` : 'choose'; // what he ticked is what he hears next
}

const captionLine = (text) => String(text ?? '').replace(/[<>]/g, '').trim(); // as src/scripting/platform.js writes a hook on top of the Instagram caption
/** A video from a script: its Instagram caption starts with the hook of the script, and another opening does not change that. */
export function captionStays({ recording, pkg }) {
  const hook = captionLine(pkg.hooks?.[pkg.recommendedHook ?? 0]?.text);
  return !recording && hook !== '' && (pkg.platforms?.instagram?.caption ?? '').split('\n')[0].trim() === hook;
}
