// UI3 step 6: reading a script one line at a time. Pure: no DOM. The lines, their stress and pause marks, energy and pace come from the recording
// card's own reader (v2/features/record/record.model.js); this file adds the place kept after a reload, the text size and the keys of this screen.
import { linesFrom, clampStep, DEFAULT_SIZE_STEP, SIZE_STEPS } from '../../../v2/features/record/record.model.js';

export { SIZE_STEPS, DEFAULT_SIZE_STEP, clampStep };
export { start, next, back, isDone, sizeUp, sizeDown, frames, filmMode } from '../../../v2/features/record/record.model.js';

const PLACE = 'v5.record.place.';
const SIZE = 'v5.record.size';
const SOURCE = 'v5.record.source';

/** { title, lines, cues, hasMarks, lang } from the video's answer (GET /api/content/:id). Never throws. */
export const lineCues = (detail) => linesFrom(detail);

/** A short fingerprint of the lines: a place saved for another script is not trusted. */
export function fingerprint(lines) {
  let h = 5381;
  for (const ch of lines.join('\n')) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return h.toString(36);
}

const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

/** Keeps the line he is on. Storage that refuses is ignored: the place is a convenience, never a reason to stop. */
export function savePlace(storage, id, index, lines) {
  safe(() => storage?.setItem(PLACE + id, JSON.stringify({ i: index, f: fingerprint(lines) })));
}

/** The line to start on: the saved one when it belongs to this script and still exists (the finished state counts), else the first. */
export function readPlace(storage, id, lines) {
  const saved = safe(() => JSON.parse(storage?.getItem(PLACE + id) ?? 'null'), null);
  if (!saved || saved.f !== fingerprint(lines)) return 0;
  return Number.isInteger(saved.i) && saved.i >= 0 && saved.i <= lines.length ? saved.i : 0;
}

/** What he chose to record, kept in this browser. */
export const saveSource = (storage, source) => safe(() => (source === 'camera' || source === 'voice') && storage?.setItem(SOURCE, source));
/** A video written for his face starts on the camera; any other on his last choice, else voice only. The camera opens only on his press. */
export const presetSource = (detail, storage) => (detail?.version?.package?.presenter?.mode === 'camera' || safe(() => storage?.getItem(SOURCE), null) === 'camera' ? 'camera' : 'voice');

export const saveSize = (storage, step) => safe(() => storage?.setItem(SIZE, String(clampStep(step))));
export const readSize = (storage) => {
  const raw = safe(() => storage?.getItem(SIZE), null);
  return raw === null || raw === undefined ? DEFAULT_SIZE_STEP : clampStep(Number(raw));
};

const TYPING = 'input, textarea, select, [contenteditable], audio, video'; // a take player's own keys (seek, play) are its own
const NATIVE_SPACE = 'button, a[href], summary';
const free = (ev) => ev && !ev.defaultPrevented && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.repeat && !ev.target?.closest?.(TYPING);
const onNative = (ev) => Boolean(ev.target?.closest?.(NATIVE_SPACE));

/** What a key means while reading: 'next' | 'back' | 'sizeUp' | 'sizeDown' | 'record' | 'escape' | null. Typing, modifier keys (browser zoom, reload),
 * key repeat and Space on a focused button are not ours. */
export function keyAction(ev) {
  if (!free(ev)) return null;
  switch (ev.key) {
    case ' ': case 'Spacebar': return onNative(ev) ? null : 'next';
    case 'ArrowRight': return 'next';
    case 'ArrowLeft': return 'back';
    case '+': case '=': return 'sizeUp';
    case '-': return 'sizeDown';
    case 'r': case 'R': return 'record';
    case 'Escape': return 'escape';
    default: return null;
  }
}

/** What a key means in the scrolling prompter: 'toggle' | 'faster' | 'slower' | 'mirror' | 'full' | null. */
export function prompterKey(ev) {
  if (!free(ev)) return null;
  switch (ev.key) {
    case ' ': case 'Spacebar': return onNative(ev) ? null : 'toggle';
    case 'ArrowUp': return 'faster';
    case 'ArrowDown': return 'slower';
    case 'm': case 'M': return 'mirror';
    case 'f': case 'F': return 'full';
    default: return null;
  }
}
