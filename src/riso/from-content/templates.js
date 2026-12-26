// How each shot of a script-made Riso reel is drawn. Every place, size and layout is here (taken from a card that passed the engine's
// gates); the AI only names a template, a drawing and words of the line (card.js checks them). Pure functions.
import { landing } from './shots.js';
import { losesNot, trimmed } from './phrases.js';
import { pageBeat, pageDurs, withinLimits } from './pages.js';

// What a template is filled with, thing by thing: a drawing, or words of at most `max` letters (`one` = a single word).
const DRAWING = Object.freeze({ kind: true, max: 16 });
const words = (max, one = false) => Object.freeze({ max, one, need: true });
export const TEMPLATES = Object.freeze({
  picture: Object.freeze({ say: 'one drawing; words = its short name, or empty', things: [DRAWING] }),
  words: Object.freeze({ say: 'first thing: the key words, typed on a card; second thing: a drawing under it', things: [words(34), DRAWING] }),
  two: Object.freeze({ say: 'two drawings that are compared; words = the name of each', things: [DRAWING, DRAWING] }),
  list: Object.freeze({ say: '2 or 3 short items that are ticked one after another', things: [words(18), words(18), { ...words(18), optional: true }] }),
  flip: Object.freeze({ say: 'first thing: the wrong claim, crossed out; second thing: the right one', things: [words(24), words(24)] }),
  opener: Object.freeze({ say: 'first thing: the question that hooks the viewer; second thing: a drawing under it', things: [words(34), DRAWING] }),
  close: Object.freeze({ say: 'the few words that matter most, alone on a small card', things: [words(28)] }),
  number: Object.freeze({ say: 'one drawing over the number of the line (the number is drawn by the app)', things: [DRAWING] }),
  ending: Object.freeze({ say: 'the one word the viewer should write in the comments', things: [words(16, true)] }),
  // only with an engine that prints pages (pages.js holds its views and how many letters each takes)
  page: Object.freeze({ say: 'a printed page: first thing = which page (its kind) and the title on it; second thing = the one line on it that gets marked', things: [{ page: true, need: true }, words(18)] }),
});
const ROLE_TEMPLATES = Object.freeze({ opener: ['opener'], close: ['close'], number: ['number'], ending: ['ending'] });
const ROOMY_S = 2.4, SHORT_S = 1.7; // two things need the first; under the second only one quick thing is read
const lasts = (shot) => shot.e - shot.s;
/** The templates a shot may use; paged = the engine prints pages. */
export function templatesFor(shot, paged = false) {
  if (ROLE_TEMPLATES[shot.role]) return ROLE_TEMPLATES[shot.role];
  if (lasts(shot) < SHORT_S) return ['picture'];
  if (lasts(shot) < ROOMY_S) return ['picture', 'words'];
  return ['picture', 'words', 'two', 'list', 'flip', ...(paged ? ['page'] : [])];
}

const COMMENT_REPLY = 'Comment mein batao!'; // hinglish-ok: drawn in the Hinglish reel, not in the app
const askDur = (text) => Math.min(0.9, text.length * 0.03);
const typeDur = (text) => Math.min(1.6, text.length * 0.045);
const PICTURE_S = 0.3, TICK_S = 0.25, FLIP_S = 0.5;
const commentDur = (keyword) => Math.max(0.4, keyword.length * 0.08) + 0.8;

const pic = ({ kind, text }, at, { x = 540, y = 790, w = 700 } = {}) => ({ beat: 'picture', x, y, args: { kind, ...(text ? { label: text } : {}), w, at } });
const lowPic = (thing, at) => pic(thing, at, { y: 1085, w: 680 });
const ask = (n, text, at, { y = 790, w = 600, scale = 1.4 } = {}) => ({ beat: 'objection', x: 540, y, args: { n, w, text, at }, scale });
const type = (text, at, { y = 575, w = 600, scale = 1.2 } = {}) => ({ beat: 'typeLine', x: 540, y, args: { w, text, at }, scale });

/** When each thing lands: every one on its own word, in order. */
function landings(shot, things, durs) {
  return things.reduce((out, thing, i) => {
    const at = landing(shot, thing.at, durs[i], { after: out.at(-1)?.word ?? null });
    return [...out, at.word || i === 0 ? at : { start: 0.1 + 0.4 * i }];
  }, []);
}

const is = (recent, name) => recent.length === 2 && recent.every((l) => l === name);

// template -> (shot, things, { recent, n, series, pages }) => { beats, layout? }; recent = the layouts of the two shots before
const DRAW = {
  picture: (shot, [a], { recent }) => {
    const at = landing(shot, a.at, PICTURE_S);
    return recent.at(-1) === 'hero' ? { beats: [pic(a, at)] } : { layout: 'hero', beats: [pic(a, at, { x: 538, y: 834, w: 790 })] };
  },
  words: (shot, [a, b], { recent, n }) => {
    if (is(recent, 'word')) return { beats: [ask(n, a.text, landing(shot, a.at, askDur(a.text)))] };
    const [first, second] = landings(shot, [a, b], [typeDur(a.text), PICTURE_S]);
    return { layout: 'word', beats: [type(a.text, first), lowPic(b, second)] };
  },
  two: (shot, [a, b], { recent, n }) => {
    const [first, second] = landings(shot, [a, b], [PICTURE_S, PICTURE_S]);
    if (is(recent, 'duo')) return DRAW.picture(shot, [a], { recent, n });
    return { layout: 'duo', beats: [pic(a, first, { x: 420, y: 568, w: 610 }), pic(b, second, { x: 660, y: 1102, w: 610 })] };
  },
  list: (shot, things, { recent }) => {
    const ats = landings(shot, things, things.map(() => TICK_S));
    const steps = things.map(({ text }, i) => ({ label: text, at: ats[i] }));
    const low = is(recent, 'stack');
    return { ...(low ? { layout: 'hero' } : {}), beats: [{ beat: 'checklist', x: 540, y: low ? 860 : 790, args: { w: low ? 600 : 560, steps }, scale: low ? 1.5 : 1.4 }] };
  },
  flip: (shot, [a, b], { recent }) => {
    const low = is(recent, 'stack');
    return { ...(low ? { layout: 'hero' } : {}), beats: [{ beat: 'mythFlip', x: 540, y: low ? 834 : 790, args: { wrong: a.text, right: b.text, at: landing(shot, a.at, FLIP_S), w: 680 }, scale: 1.3 }] };
  },
  // full at frame 0: the engine shows the opening question finished, and the drawing is there from the start
  opener: (shot, [a, b]) => ({ layout: 'word', beats: [ask(1, a.text, landing(shot, shot.words[0].w, askDur(a.text)), { y: 560, scale: 1.2 }), lowPic(b, { start: 0 })] }),
  close: (shot, [a], { n }) => ({ beats: [ask(n, a.text, landing(shot, a.at, askDur(a.text)), { y: 780, w: 480, scale: 1 })] }),
  number: (shot, [a]) => {
    const { key, value, decimals, prefix, suffix } = shot.number;
    return { layout: 'word', beats: [pic(a, landing(shot, a.at, PICTURE_S), { y: 570, w: 600 }),
      { beat: 'counter', x: 540, y: 1090, scale: 1.4, args: { w: 560, from: 0, to: value, decimals, prefix, suffix, at: { word: key } } }] };
  },
  ending: (shot, [a]) => ({ beats: [{ beat: 'commentCta', x: 540, y: 790, args: { keyword: a.text, reply: COMMENT_REPLY, at: landing(shot, a.at, commentDur(a.text)), w: 575 } }] }),
  // each moment is the first word of what appears then, so the marker lands as the voice says it
  page: (shot, things, { series, pages }) => {
    const [{ kind, text: title }, { text: marked }] = things;
    const page = pages.find((p) => p.view === kind);
    const [first, second] = landings(shot, things.map((t) => ({ ...t, at: t.text.split(' ')[0] })), pageDurs(page.beat, title, marked));
    return { layout: 'word', beats: [pageBeat(page, { title, marked, first, second, series })] };
  },
};

const PLAIN_WORDS = 4, PLAIN_LETTERS = 30, WORD_LETTERS = 14;
const clean = (w) => w.replace(/^[^\p{L}\p{N}₹$]+|[^\p{L}\p{M}\p{N}%+#]+$/gu, '');
/** The words of a shot, part by part (a part ends at a comma or a stop). */
const partsOf = (words) => words.reduce((parts, w, i) => (i > 0 && !/[.,;:?!।]["')]*$/.test(words[i - 1]) ? [...parts.slice(0, -1), [...parts.at(-1), w]] : [...parts, [w]]), []);
/** The first words of the shot's first part (of two words or more), as many as fit on a card; '' when none fit or a "not" would be left out. */
function plainText(shot) {
  const parts = partsOf(shot.words.map((w) => w.w).filter((w) => clean(w)));
  const part = parts.find((p) => p.length > 1) ?? parts[0] ?? [];
  const words = part.map(clean);
  const fitting = words.slice(0, PLAIN_WORDS).findIndex((w, i, all) => w.length > WORD_LETTERS || all.slice(0, i + 1).join(' ').length > PLAIN_LETTERS);
  const fits = trimmed(words.slice(0, fitting < 0 ? PLAIN_WORDS : fitting));
  const from = words.indexOf(fits[0]);
  return fits.length === 0 || losesNot(words, from, from + fits.length) ? '' : fits.join(' ');
}

// drawings that fit nearly any line; a speech bubble says somebody is talking, so it is the last resort
const CALM = ['book', 'search', 'web'];
function plainKind(kinds, n) {
  const others = kinds.filter((k) => k !== 'chat');
  const calm = CALM.filter((k) => others.includes(k));
  return calm[n % calm.length] ?? others[0] ?? kinds[0];
}

/** The safe drawing of a shot the AI could not fill: its own first words on a card. */
function plainScene(shot, { kinds, n }) {
  const drawing = { kind: plainKind(kinds, n), text: '' };
  const text = plainText(shot);
  if (shot.role === 'opener' && text) return DRAW.opener(shot, [{ text }, drawing]);
  if (shot.role === 'number') return DRAW.number(shot, [{ ...drawing, at: '' }]);
  if (shot.role === 'ending') {
    const keyword = shot.words.map((w) => clean(w.w)).filter((w) => w.length >= 2 && w.length <= 16).at(-1) ?? 'comment';
    return DRAW.ending(shot, [{ text: keyword, at: '' }]);
  }
  if (!text) return { beats: [pic(drawing, landing(shot, '', PICTURE_S))] };
  if (shot.role === 'close') return DRAW.close(shot, [{ text, at: '' }], { n });
  return { beats: [n % 2 || lasts(shot) < SHORT_S ? ask(n, text, landing(shot, '', askDur(text))) : type(text, landing(shot, '', typeDur(text)), { y: 790, w: 680, scale: 1.2 })] };
}

const REHOOKS = ['question', 'promise', 'example', 'turn', 'proof', 'contrast', 'result'];
const REHOOK_EVERY_S = 5;

/** A drawing as "typed words over a drawing" when there are words and time for it, so a card of nothing but drawings gets words. */
function withWords(fill, shot) {
  const drawing = fill.things.find((t) => t.kind), said = fill.things.find((t) => t.text);
  return lasts(shot) >= SHORT_S && drawing && said ? { template: 'words', things: [said, { ...drawing, text: said === drawing ? '' : drawing.text }] } : fill;
}

const isPicture = (b) => b.beat === 'picture'; // a page is a whole printed sheet of words, not one of these drawings
const tooManyPictures = (scenes) => {
  const beats = scenes.flatMap((s) => s.beats);
  return beats.filter(isPicture).length * 2 > beats.length;
};

function scenesOf(shots, fills, { kinds, series, pages }) {
  return shots.reduce((scenes, shot, i) => {
    const recent = scenes.slice(-2).map((s) => s.layout ?? 'stack');
    const fill = fills.get(shot.id);
    const n = 4 + (i % 6); // only a pick between looks: the bubbles get their number afterwards (numbered)
    return [...scenes, fill ? DRAW[fill.template](shot, fill.things, { recent, n, series, pages }) : plainScene(shot, { kinds, n })];
  }, []);
}

/** Drawings are at most about half of what is on screen: the latest drawing shots become words over a drawing, or just words. */
function balanced(shots, fills, reel) {
  const latestFirst = [...shots].reverse();
  for (const change of [withWords, () => null]) {
    for (const shot of latestFirst) {
      if (!tooManyPictures(scenesOf(shots, fills, reel))) return fills;
      const fill = fills.get(shot.id);
      const next = fill && ['picture', 'two'].includes(fill.template) ? change(fill, shot) : fill;
      fills = next ? new Map(fills).set(shot.id, next) : new Map([...fills].filter(([k]) => k !== shot.id));
    }
  }
  return fills;
}

const MOST_BUBBLES = 9; // the engine's badge has one digit
/** The question bubbles of the reel are numbered 1, 2, 3 in the order they appear (a reel with more than 9 starts at 1 again). */
function numbered(scenes) {
  let count = 0;
  return scenes.map((scene) => ({ ...scene, beats: scene.beats.map((b) => (b.beat === 'objection' ? { ...b, args: { ...b.args, n: (count++ % MOST_BUBBLES) + 1 } } : b)) }));
}

/** The whole card (the engine's card v2) of the shots; fills = shot id -> { template, things: [{ kind, text, at }] }, a shot without one is plain. */
export function cardOf(shots, fills, { kinds, series, pages = [] }) {
  const reel = { kinds, series, pages };
  const kept = withinLimits(shots, fills, plainKind(kinds, 0));
  const drawn = numbered(scenesOf(shots, balanced(shots, kept, reel), reel));
  let last = -Infinity, hooks = 0;
  const hooked = drawn.map((scene, i) => {
    if (shots[i].s - last < REHOOK_EVERY_S) return scene;
    last = shots[i].s;
    return { ...scene, rehook: REHOOKS[hooks++ % REHOOKS.length] };
  });
  const scenes = {};
  for (const [i, shot] of shots.entries()) {
    if (!shot.cut) scenes[shot.line] = hooked[i];
    else scenes[shot.line] = { ...scenes[shot.line], split: { word: shot.cut, ...hooked[i] } };
  }
  return { version: 2, format: 'from-script', series, scenes };
}
