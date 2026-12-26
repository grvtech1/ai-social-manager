// What he typed on "New picture post" stays in this browser until a post is made from it (core/drafts.js), so Back, a reload or a wrong press loses nothing.
// The storage is handed in; without one the page works and keeps nothing.
const PAGE = 'new-picture';
const FIELD = Object.freeze({ own: 'line-own', ownKind: 'line-own-kind', note: 'line-note' });

/** drafts = createDrafts(...). */
export function createKept(drafts) {
  const read = (name) => drafts.read(PAGE, FIELD[name], '')?.text ?? '';
  return Object.freeze({
    words: () => Object.freeze({ own: read('own'), ownKind: read('ownKind') || 'daily', note: read('note') }),
    keep: (name, text) => { if (text) drafts.save(PAGE, FIELD[name], text, ''); else drafts.clear(PAGE, FIELD[name]); },
  });
}
