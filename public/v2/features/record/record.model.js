// R4-V2 P6.5: the pure part of recording mode (no DOM): the lines of a video, the position, the film progress and the key map.
// Position = { index, total } (frozen). index runs 0..total-1 over the lines; index === total is the done state ("That was the last line").

const TITLE_MAX = 200;

const position = (index, total) => Object.freeze({ index, total });

/** { title, lines, lang } from one GET /api/content/:id answer. Lines = the narration of each scene, blank ones dropped. Never throws. */
export function linesFrom(detail) {
  const scenes = detail?.version?.package?.scenes;
  const lines = Array.isArray(scenes) ? scenes.map((s) => (typeof s?.narration === 'string' ? s.narration.trim() : '')).filter(Boolean) : [];
  const hinglish = detail?.item?.language === 'hinglish' || detail?.version?.package?.language === 'hinglish';
  return Object.freeze({ title: String(detail?.item?.title ?? '').slice(0, TITLE_MAX), lines: Object.freeze(lines), lang: hinglish ? 'hi-Latn' : '' });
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

/** What a key press means in recording mode: 'next' | 'back' | 'leave' | null. Typing, Ctrl/Alt/Meta, key repeat and a focused button (Space) are not ours. */
export function keyAction(ev) {
  if (!ev || ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return null;
  const target = ev.target;
  if (target?.closest?.(TYPING)) return null;
  if (ev.key === 'Escape') return 'leave';
  if (ev.key === 'ArrowLeft') return 'back';
  if (ev.key === ' ' || ev.key === 'Spacebar') return target?.closest?.(NATIVE_SPACE) ? null : 'next';
  return null;
}
