// UI3: the Edit page while his words are not found yet, and the row about files that have none. Simple English; {name}, {names}, {k}, {n}
// and {why} are filled by the views.
export const MINUTES = Object.freeze({ one: '1 minute', many: '{n} minutes' });

export const WAIT = Object.freeze({
  find: 'Find my words',
  findFailed: 'It did not start: {why}',
  laptop: 'This starts on the laptop only. Open this page there.',
  takes: 'Open Your takes',
  files: 'Files without words',
});

export const NOWORDS = Object.freeze({
  one: '1 of {n} files has no words: {name}.',
  many: '{k} of {n} files have no words: {names}.',
  why: '{name} ({why})',
  again: 'Hear it again',
  againMany: 'Hear them again',
  out: 'Leave it out',
  outMany: 'Leave them out',
  running: 'The app is finding the words in {names} now. If you have not changed your edit, it is made again with them.',
  queued: 'The app finds the words in {names} next. If you have not changed your edit, it is made again with them.',
  failed: 'It did not start: {why}',
  outFailed: 'Not left out: {why}',
  lost: 'The answer did not arrive. Reload the page to see what was done.',
  made: 'Your edit is made again with {names}.',
  madeAgain: 'Your edit is made again.',
  leftOut: 'Left out: {names}. You can put it back on ',
  leftOutMany: 'Left out: {names}. You can put them back on ',
  stays: '{telling} Your own edit stays as it is. You can choose them on ',
  takes: 'Your takes',
});
