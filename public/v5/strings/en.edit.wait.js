// UI3: the Edit page while his words are not found yet, and the row about files that have none. Simple English; {name}, {names}, {k}, {n}
// and {why} are filled by the views.
export const MINUTES = Object.freeze({ one: '1 minute', many: '{n} minutes' });

export const WAIT = Object.freeze({
  find: 'Find my words',
  make: 'Make my first edit',
  findFailed: 'It did not start: {why}',
  laptop: 'This starts on the laptop only. Open this page there.',
  takes: 'Open Your takes',
  files: 'Files without words',
});

/** From his saved files to his edit, as the page of a recording says it. {n} files or minutes, {k} the file it is at, {minutes} in words. */
export const STEPS = Object.freeze({
  label: 'From your files to your edit',
  saved: 'Saved {n} files',
  savedOne: 'Saved 1 file',
  long: '{saved}, {time} long',
  startsIn: 'Finding your words starts in about {minutes}',
  startsNext: 'Finding your words starts when the app is free',
  paused: 'Background work is paused. This starts when you switch it back on in Settings, under Stop and pause.', // his own switch: nothing starts by itself then
  finding: 'Finding your words',
  here: 'Finding your words on this laptop',
  laptop: 'Finding your words on the laptop',
  kaggle: 'Finding your words on Kaggle',
  file: '{what}: file {k} of {n}',
  left: ', about {n} min left',
  late: ', a little longer than usual',
  found: 'Your words are found',
  notYet: 'The app has not listened to your files yet.',
  edit: 'Making your first edit',
  ask: 'The free AI is still reading your words. It can take 2 minutes, then your first edit is made',
  editNext: 'Your first edit starts when the app is free',
  notMade: 'Your first edit is not made yet.',
  notMadeWhy: 'Your first edit was not made: {why}',
  close: 'You can close this page. Home says when it is ready.',
});

export const NOWORDS = Object.freeze({
  one: '1 of {n} files has no words, so it is not in your edit: {name}.',
  many: '{k} of {n} files have no words, so they are not in your edit: {names}.',
  why: '{name} ({why})',
  again: 'Hear it again',
  againMany: 'Hear them again',
  out: 'Leave it out',
  outMany: 'Leave them out',
  running: 'The app is finding the words in {names} now{left}. If you have not changed your edit, it is made again with them, but not while its video is being made.',
  left: ', about {n} min left',
  late: ', a little longer than usual',
  queued: 'The app finds the words in {names} next. If you have not changed your edit, it is made again with them, but not while its video is being made.',
  paused: 'Background work is paused. The app finds the words in {names} when you switch it back on in Settings, under Stop and pause.',
  failed: 'It did not start: {why}',
  outFailed: 'Not left out: {why}',
  lost: 'The answer did not arrive. Reload the page to see what was done.',
  made: 'Your edit is made again with {names}.',
  madeAgain: 'Your edit is made again.',
  leftOut: 'Left out: {names}. You can put it back on ',
  leftOutMany: 'Left out: {names}. You can put them back on ',
  stays: '{telling} Your own edit stays as it is. You can choose them on ',
  aiNotAsked: 'This edit was made with simple rules. Google\'s AI did not read your words, because the app had not told you that it would. To ask it, press "Write the words again" on each take in ',
  takes: 'Your takes',
});
