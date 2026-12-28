// His heard words, spelled right, on the Edit screen (pure). What the draft says about each sentence comes with `captionLines` (src/content/caption-truth.js).
import { WORDS } from '../../strings/en.words.js';
import { fmt } from '../../strings/en.js';

const counted = (words, n) => (n === 1 ? words.one : fmt(words.many, { n }));

/** The other places of the words he has just corrected in sentence `lineId`: { n, name, said, commands }, or null when there is none (any more). */
export function morePlaces(captionLines, lineId) {
  const more = captionLines?.lines?.find((row) => row.id === lineId)?.more ?? [];
  const n = more.reduce((sum, row) => sum + row.places, 0);
  return n ? { n, name: counted(WORDS.more, n), said: counted(WORDS.changed, n), commands: more.map((row) => ({ type: 'caption.line', lineId: row.lineId, text: row.text })) } : null;
}
