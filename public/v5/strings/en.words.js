// The heard words of a recording that are spelled right: what is said about them on the Edit screen and in Settings. Simple English, no dash.
export const WORDS = Object.freeze({
  // under a sentence whose caption he has just corrected
  more: Object.freeze({ one: 'Change it in 1 more place', many: 'Change it in {n} more places' }),
  leave: 'Leave them',
  now: '{heard} is {right} now.',
  changed: Object.freeze({ one: 'Changed in 1 more place.', many: 'Changed in {n} more places.' }),

  // over his words: what the app spelled right, and what he should listen to
  row: 'Your words',
  fixed: Object.freeze({ one: '1 word corrected', many: '{n} words corrected' }),
  toCheck: Object.freeze({ one: '1 word to check', many: '{n} words to check' }),
  fixedTitle: 'Words the app corrected',
  fixedWhy: 'On the left is what the app heard, on the right what your video says now.',
  isNow: 'is now',
  hear: 'Hear it',
  hearOf: 'Hear {now}',
  putBack: 'Put back',
  putBackOf: 'Put back {heard} for {now}',
  isBack: '{heard} is back. Undo takes that away again.',
  close: 'Close',

  // the walk: one word after the other
  walkTitle: 'Word {n} of {of}',
  ask: 'Did you say this?',
  asks: Object.freeze({ turns: 'This word changes the meaning. Did you say this?', two: 'You wrote this in two ways before. Which one is it?' }),
  field: 'The sentence. Correct the word here',
  again: 'Hear it again',
  right: 'Yes, it is right',
  save: 'Save, next word',
  or: 'Or did you say',
  keys: 'Enter goes on. Tab plays it again. Arrow down takes the other word. Esc stops.',
  keysPlain: 'Enter goes on. Tab plays it again. Esc stops.',
  stop: 'Stop',
  empty: 'Type the sentence, or press Esc to stop.',
  noSound: 'The preview is still being made, so the word cannot be played yet.',
  saveFailed: 'Not saved: {why}',
  done: 'Your words are checked.',

  // Settings, "Look and captions"
  listTitle: 'Words you corrected',
  listWhy: 'When the app hears one of these again, it writes it your way.',
  listTwo: 'You wrote it in two ways, so the app asks you.',
  listMaybe: 'It may be another name, so the app asks you.',
  listNone: 'Nothing here yet. Correct a word in a caption on the Edit screen, and it stands here for your next recording.',
  listLoading: 'Reading your words…',
  listFailed: 'Your words could not be read: {why}',
  becomes: 'is written',
  remove: 'Remove',
  removeOf: 'Remove: {heard}, written {right}',
  removed: 'Removed. The app writes {heard} as it hears it again.',
  removeFailed: '{heard} could not be removed: {why}',
  retry: 'Try again',
});
