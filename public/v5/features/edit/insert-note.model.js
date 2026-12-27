// App v5 B1 (S5b): the line the insert panel shows for a card that is not, or may not be, in the video. Pure. The server says
// which reason (the draft's `insertNotes`, src/content/insert-notes.js); the words are here, in simple English. No note, no line.
// A 3D, screen or paper card was never drawn: its row in the tools of the sentence says that itself (over.tags.view.js).
import { STRINGS, fmt } from '../../strings/en.js';
import { OVER } from '../../strings/en.over.js';

const E = STRINGS.edit;

const approved = (_n, { count }) => (count === 1
  ? fmt(E.cardApprovedOne, { what: E.insertsOne })
  : fmt(E.cardApprovedMany, { what: fmt(E.insertsMany, { n: count }) }));

const SENTENCES = Object.freeze({
  off: (n) => fmt(E.cardOff, { n }),
  split: (n) => fmt(E.cardSplit, { n }),
  'no-geometry': (n) => fmt(E.cardNoGeometry, { n }),
  approved,
  'take-gone': (n) => fmt(E.cardTakeGone, { n }),
  'line-out': (n) => fmt(E.cardLineOut, { n }),
  'all-cut': (n) => fmt(E.cardAllCut, { n }),
});

/**
 * The sentence for one note ({ code, count?, say? }) of an insert of the document; '' for no note or a code this screen does
 * not know. For a file of his over the words: what already stands there comes in the app's own words (`say`).
 */
export function noteLine(note, { n, look }) {
  if (!note) return '';
  if (look === 'file') return note.say ?? OVER.notes[note.code] ?? '';
  return Object.hasOwn(SENTENCES, note.code) ? SENTENCES[note.code](n, note) : '';
}
