// App v5 P1B (PR B4): the Script screen's line rules. Pure and immutable: every change returns a NEW state, the input is never touched.
// `state` = fromLooks() (script.data.js). The 6 looks are Home's catalog (home.model.js LOOKS): one list.
import { LOOKS } from '../home/home.model.js';
import { STRINGS, fmt } from '../../strings/en.js';

const S = STRINGS.script;
const KEYS = new Set(LOOKS.map((l) => l.key));
// Looks no engine makes yet: he may pick them, and the screen says they are made in the Make step.
const MADE_LATER = new Set(['3d', 'riso']);
const COUNT_KEYS = Object.freeze([...LOOKS.map((l) => l.key), 'other', 'none']);

export const linesWithoutLook = (state) => (state.lines ?? []).filter((l) => l.look === null).length;

/** { face, 3d, screen, riso, clip, text, other, none }: how many lines use each look, a look this screen does not know ('other'), and none yet. */
export function lookCounts(lines) {
  const counts = Object.fromEntries(COUNT_KEYS.map((k) => [k, 0]));
  for (const l of lines) counts[l.look === null ? 'none' : l.unknownLook ? 'other' : l.look] += 1;
  return Object.freeze(counts);
}

/** '8 lines · about 48 seconds' (the seconds are left out when the length is not known). */
export function headline({ lineCount, seconds }) {
  const lines = lineCount === 1 ? S.lineOne : fmt(S.lineMany, { n: lineCount });
  if (seconds === null || seconds === undefined) return lines;
  const s = Math.round(seconds);
  return `${lines} · ${s === 1 ? S.aboutOne : fmt(S.aboutMany, { s })}`;
}

/** Seconds into the video as m:ss ('' when not known). */
export function clock(at) {
  if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return '';
  const total = Math.floor(at);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** The small grey words under a line: only the hook and the ask for comments are named. */
export const roleText = (role) => S.role[role] ?? '';

/**
 * The menu behind a line's tag: the looks the server lists (all 6 when it lists none), in catalog order, with the look he picks by hand
 * (Paper drawing: never mixed in for him, see home.model.js) last.
 */
export function menuLooks(state) {
  const wanted = new Set((state.looks ?? []).map((l) => l.key));
  const known = LOOKS.filter((l) => wanted.size === 0 || wanted.has(l.key));
  const ordered = [...known.filter((l) => l.mixable), ...known.filter((l) => !l.mixable)];
  return Object.freeze(ordered.map((l) => Object.freeze({ key: l.key, label: l.label, tag: l.tag, use: l.use, mixable: l.mixable, note: MADE_LATER.has(l.key) ? S.madeLater : '' })));
}

/** Up (-1) and Down (+1) in the menu: stops at the ends; no look yet (or an unknown one) starts at the first. */
export function stepLook(keys, current, delta) {
  const at = keys.indexOf(current);
  if (at === -1) return keys[0];
  return keys[Math.min(keys.length - 1, Math.max(0, at + delta))];
}

const replaceLine = (state, line) => {
  const lines = state.lines.map((l) => (l.lineId === line.lineId ? Object.freeze({ ...line }) : l));
  return Object.freeze({ ...state, lines: Object.freeze(lines), unplanned: linesWithoutLook({ lines }) });
};

/** The line as the server answered it (or the old line, to roll a failed change back). Unknown line: the same state. */
export const withLine = (state, line) => (state.lines.some((l) => l.lineId === line.lineId) ? replaceLine(state, line) : state);

const NEUTRAL_FRAME = Object.freeze({ kind: 'none', url: null, text: null, real: false });

/**
 * His pick shown at once, before the server answers: the look, "his" as the source, no AI reason, no AI pick, and a neutral well in
 * place of the old picture (it belonged to the old look). The rev stays until the answer, which brings the new frame.
 */
export function setLookOptimistic(state, lineId, look) {
  const line = state.lines.find((l) => l.lineId === lineId);
  if (!line || !KEYS.has(look) || line.look === look) return state;
  const { unknownLook: _known, ...rest } = line; // the new look is one this screen knows
  return replaceLine(state, { ...rest, look, source: 'owner', reason: '', pickId: null, frame: NEUTRAL_FRAME });
}

/**
 * The notes above the lines, in order. First the AI PICK with its reason and the Undo of the first open pick that still has lines
 * (never hidden by anything else). Then what is going on: planning while the plan runs, "taken back" after Undo, or "no look yet"
 * when lines still have none. Nothing to say: an empty list.
 */
export function lookNotes(state, { planning = false, undone = false } = {}) {
  const notes = [];
  const undoId = state.lines.find((l) => l.pickId)?.pickId ?? null;
  if (undoId) notes.push(Object.freeze({ kind: 'pick', reason: S.note.pick, undoId }));
  if (planning) notes.push(Object.freeze({ kind: 'planning' }));
  else if (undone) notes.push(Object.freeze({ kind: 'undone' }));
  else if (linesWithoutLook(state) > 0) notes.push(Object.freeze({ kind: 'missing' }));
  return Object.freeze(notes);
}

/**
 * A sentence the server gave many lines stands once above them: "You say this to the camera." under all five lines says nothing five
 * times. Returns { said, text } (lines that carry `said` leave it out; text says which lines it is about) or null.
 */
export function sharedSentence(lines) {
  const saidBy = (l) => (!l.unknownLook && l.source === 'ai' ? l.reason : '');
  for (const s of S.shared) {
    const n = lines.filter((l) => saidBy(l) === s.said).length;
    if (n > 1) return Object.freeze({ said: s.said, text: n === lines.length ? s.all : s.some });
  }
  return null;
}
