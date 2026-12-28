// App v5: files of his that are in no edit because they have no words (Home, Check). Same rules as en.js: simple English, no emoji. Pure: no imports.
export const MISSING = Object.freeze({
  one: '1 of your {n} files has no words yet, so it is not in {place}.',
  many: '{k} of your {n} files have no words yet, so they are not in {place}.',
  alone: 'Your file has no words yet, so there is no edit.',
  none: 'Your files have no words yet, so there is no edit.',
  made: Object.freeze({ alone: 'Your file has no words yet.', none: 'Your files have no words yet.' }),
  named: '{line} It is called {names}.',
  namedMany: '{line} They are called {names}.',
  place: Object.freeze({ edit: 'the edit', video: 'this video' }),
  open: 'Open Edit',
});
