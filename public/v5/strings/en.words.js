// The heard words of a recording that are spelled right: what is said about them on the Edit screen and in Settings. Simple English, no dash.
export const WORDS = Object.freeze({
  // under a sentence whose caption he has just corrected
  more: Object.freeze({ one: 'Change it in 1 more place', many: 'Change it in {n} more places' }),
  leave: 'Leave them',
  changed: Object.freeze({ one: 'Changed in 1 more place.', many: 'Changed in {n} more places.' }),

  // Settings, "Look and captions"
  listTitle: 'Words you corrected',
  listWhy: 'When the app hears one of these again, it writes it your way.',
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
