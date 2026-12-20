// App v5 B1 (S5b): the line the insert panel shows for a card that is not, or may not be, in the video. Pure. The server says
// which reason (the draft's `insertNotes`, src/content/insert-notes.js); the words are here, in simple English. No note, no line.
import { STRINGS, fmt } from '../../strings/en.js';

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
  'waits-3d': () => E.waits3d,
  'waits-screen': () => E.waitsScreen,
  'waits-paper': () => E.waitsPaper,
});

/** The sentence for one note ({ code, count? }) of the card the screen calls Insert `n`; '' for no note or a code this screen does not know. */
export function noteLine(note, n) {
  const say = note && Object.hasOwn(SENTENCES, note.code) ? SENTENCES[note.code] : null;
  return say ? say(n, note) : '';
}
