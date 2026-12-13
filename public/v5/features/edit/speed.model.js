// App v5 phase 1: "Speed of this part" on the Edit screen. Pure. The sentence a selection is in, its speed now, and the
// `speed.range` command a speed button sends (src/content/edit-speed.js checks it again on the server).
import { STRINGS } from '../../strings/en.js';

/** The speeds he can choose for a part (his choice, 13 Dec); Normal (null) takes the speed off. */
export const SPEEDS = Object.freeze([1.15, 1.2, 1.25]);

/** The kept sentence a selection ({ line: k } or { insert: n }) is in, or null. */
export function speedLine(doc, selected) {
  const ins = selected?.insert ? doc.inserts.find((x) => x.n === selected.insert) : null;
  const k = ins ? doc.words[ins.fromWord]?.line : selected?.line;
  const line = Number.isInteger(k) && k >= 0 ? doc.lines[k] : null;
  return line && line.kind === 'kept' ? line : null;
}

/** The sentence's speed: the one speed all its words have, else null (Normal, or mixed). */
export function lineSpeed(doc, line) {
  const speeds = new Set(line.words.map((i) => doc.words[i].speed));
  return speeds.size === 1 ? [...speeds][0] : null;
}

/** A speed button: { command } | { error } | null (nothing to send). speed: one of SPEEDS, or null for Normal. */
export function speedCommand(doc, selected, speed) {
  const line = speedLine(doc, selected);
  if (!line || (speed !== null && !SPEEDS.includes(speed))) return null;
  const allNormal = line.words.every((i) => doc.words[i].speed === null);
  if (speed === null ? allNormal : line.words.every((i) => doc.words[i].speed === speed)) return null;
  if (line.words.some((i) => doc.words[i].est)) return { error: STRINGS.edit.speedEstimated };
  return { command: { type: 'speed.range', takeId: doc.takeId, firstWord: line.words[0], lastWord: line.words.at(-1), speed } };
}
