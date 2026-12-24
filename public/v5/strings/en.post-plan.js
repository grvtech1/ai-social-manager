// UI3 step 5b (F14): the folded decisions of the Post screen and the sentence beside its main button. Its own file: en.js is at its size limit.
// Same rules as en.js: simple English that says what happens. Data only, no imports. {name} parts are filled in by code.
export const PLAN = Object.freeze({
  change: 'Change',
  done: 'Done',
  // what "Change" and "Done" are about, for a screen reader
  about: Object.freeze({ where: 'where it goes', when: 'when it goes out', cover: 'the cover', caption: 'the caption' }),
  notYet: 'Not ready to post yet',
  bar: 'What happens when you press the button',
  goNow: 'Goes to {names} now.',
  goNear: 'Goes to {names} {day}, {time}.',
  goOn: 'Goes to {names} on {day}, {time}.',
  goNoTime: 'Goes to {names}. Pick a day and time first.',
  trial: 'Instagram (as a Trial Reel)',
  youtubeAs: Object.freeze({
    private: 'YouTube gets it as a private video: only you can see it there.',
    unlisted: 'YouTube gets it as an unlisted video: only people with the link can see it.',
  }),
  otherZone: 'The times on this page are in {zone}, not in this computer\'s time.',
  lineChanged: 'The sentence above the button changed while the page was open. Read it again, then press the button.',
  noWhere: 'No platform is on',
  fbWaits: 'Facebook needs one more step from you',
  now: 'Now, when you press the button',
  noTime: 'No time picked yet',
  cover: 'Cover {n} of {total}',
  coverAi: 'Picked by the AI',
  noCover: 'No cover yet',
  noCoverChosen: 'No cover chosen',
  noCaption: 'No caption yet',
  unsaved: 'Changed, not saved yet',
  retry: 'Try again',
});
