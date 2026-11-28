// R4-V2 P6.5: the pure part of recording mode (no DOM): the lines of a video, the position, the film progress and the key map.
// Position = { index, total } (frozen). index runs 0..total-1 over the lines; index === total is the done state ("That was the last line").

const TITLE_MAX = 200;

const position = (index, total) => Object.freeze({ index, total });

const ENERGY = ['intense', 'high', 'normal', 'calm'];
const PACE = ['fast', 'normal', 'slow'];
const TONE_MAX = 40;
const PAUSES = Object.freeze({ '/': 'short', '//': 'long' });
const PAUSE_MARK = /(^|\s)\/\/?(?=\s|$)/g;

/** A narration as it is shown and read aloud: the stand-alone / and // pause marks of an old script are not text. */
export const stripPauses = (text) => String(text ?? '').replace(PAUSE_MARK, ' ').replace(/\s+/g, ' ').trim();

// The same comparison as cueWords in src/content/package-schema.js (the server checks it on save).
const wordsOf = (text) => String(text).replace(PAUSE_MARK, ' ').replace(/\*/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).join(' ');

/** A delivery cue as parts, in the order said: { word, stress } and { pause: 'short' | 'long' } (/ = short, // = long, *words* = stressed). */
export function cueParts(cue) {
  const parts = [];
  let stress = false;
  for (const token of String(cue ?? '').trim().split(/\s+/).filter(Boolean)) {
    if (PAUSES[token]) {
      parts.push(Object.freeze({ pause: PAUSES[token] }));
      continue;
    }
    if (token.startsWith('*')) stress = true;
    const closes = /[^*]\*/.test(token); // a star after a letter ends the stressed words
    const word = token.replace(/\*/g, '');
    if (word) parts.push(Object.freeze({ word, stress }));
    if (closes) stress = false;
  }
  return parts;
}

const oneOf = (value, allowed) => (allowed.includes(value) ? value : null);

/** How a scene is said: null, or frozen { parts, energy, pace, tone }. parts = null unless the cue says exactly the narration AND has a stress or a pause. */
function cueOf(scene) {
  const d = scene?.delivery;
  if (!d || typeof d !== 'object') return null;
  const marked = typeof d.cue === 'string' && wordsOf(d.cue) === wordsOf(scene.narration) ? cueParts(d.cue) : [];
  const parts = marked.some((p) => p.pause || p.stress) ? Object.freeze(marked) : null;
  const tone = typeof d.tone === 'string' && d.tone.trim() ? d.tone.trim().slice(0, TONE_MAX) : null;
  const cue = { parts, energy: oneOf(d.energy, ENERGY), pace: oneOf(d.pace, PACE), tone };
  return parts || cue.energy || cue.pace || cue.tone ? Object.freeze(cue) : null;
}

/**
 * { title, lines, cues, hasMarks, lang } from one GET /api/content/:id answer. Lines = the narration of each scene (pause marks removed), blank ones dropped.
 * cues[i] = how line i is said (see cueOf) or null; hasMarks = some line has stressed words or pauses. Never throws.
 */
export function linesFrom(detail) {
  const scenes = detail?.version?.package?.scenes;
  const kept = Array.isArray(scenes) ? scenes.map((s) => ({ text: stripPauses(typeof s?.narration === 'string' ? s.narration : ''), cue: typeof s?.narration === 'string' ? cueOf(s) : null })).filter((e) => e.text) : [];
  const hinglish = detail?.item?.language === 'hinglish' || detail?.version?.package?.language === 'hinglish';
  return Object.freeze({
    title: String(detail?.item?.title ?? '').slice(0, TITLE_MAX),
    lines: Object.freeze(kept.map((e) => e.text)),
    cues: Object.freeze(kept.map((e) => e.cue)),
    hasMarks: kept.some((e) => e.cue?.parts),
    lang: hinglish ? 'hi-Latn' : '',
  });
}

export const start = (total) => position(0, total);
export const isDone = (s) => s.index >= s.total;
/** The next line; past the last one is the done state and stays there. Returns the same object when nothing changes. */
export const next = (s) => (isDone(s) ? s : position(s.index + 1, s.total));
/** The line before; from the done state it is the last line again; nothing before the first. */
export const back = (s) => (s.index === 0 ? s : position(s.index - 1, s.total));

/** The film: ONE frame per line, so it always agrees with "Line N of M": 'done' before the current line, 'now' on it, 'todo' after. */
export const frames = (s) => Array.from({ length: s.total }, (_, i) => (i < s.index ? 'done' : i === s.index ? 'now' : 'todo'));

/** Up to FILM_MAX lines the film has one frame per line (24 frames fit a 360 px phone at 13 px each, never under 6 px); a longer script gets a thin progress bar. */
export const FILM_MAX = 24;
export const filmMode = (total) => (total > FILM_MAX ? 'bar' : 'frames');

const TYPING = 'input, textarea, select, [contenteditable]';
const NATIVE_SPACE = 'button, a[href], summary';

/** What a key press means in recording mode: 'next' | 'back' | 'leave' | 'sizeUp' | 'sizeDown' | null.
 * Typing, Ctrl/Alt/Meta, key repeat and a focused button (Space) are not ours.
 * + and = both mean sizeUp (= is the unshifted Plus on most keyboards); - means sizeDown.
 * Modifier + size key is left alone so Ctrl+Plus browser zoom is never intercepted. */
export function keyAction(ev) {
  if (!ev || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return null;
  const target = ev.target;
  if (target?.closest?.(TYPING)) return null;
  if (ev.key === 'Escape') return 'leave';
  if (ev.key === 'ArrowLeft') return 'back';
  if (ev.key === ' ' || ev.key === 'Spacebar') return target?.closest?.(NATIVE_SPACE) ? null : 'next';
  if (ev.key === '+' || ev.key === '=') return 'sizeUp';
  if (ev.key === '-') return 'sizeDown';
  return null;
}

// Five size steps (CSS length strings); index 2 is the middle and matches the base CSS value.
export const SIZE_STEPS = Object.freeze(['1.75rem', '2.25rem', '2.75rem', '3.5rem', '4.5rem']);
export const DEFAULT_SIZE_STEP = 2;

/** Clamps a step index to the valid range [0, SIZE_STEPS.length - 1]; anything not a whole number (a damaged saved value) is the default. */
export const clampStep = (step) => (Number.isInteger(step) ? Math.max(0, Math.min(SIZE_STEPS.length - 1, step)) : DEFAULT_SIZE_STEP);
/** Increases the size step by one, clamped at the top. */
export const sizeUp = (step) => clampStep(step + 1);
/** Decreases the size step by one, clamped at the bottom. */
export const sizeDown = (step) => clampStep(step - 1);
