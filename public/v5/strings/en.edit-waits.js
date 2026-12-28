// App v5: a change he made in Edit after the video was made (Check, the Approve box, Home, Videos). Kept apart from en.js (that file is at its size
// limit). Same rules as en.js: simple English, no Hinglish, no emoji. Pure: no imports.
export const EDIT_WAITS = Object.freeze({
  title: 'You changed something in Edit after this video was made.',
  titleSound: 'You changed something on "Captions and sound" after this video was made.', // a video that is not from a recording: it is changed there
  line: 'It is not in this video.',
  approved: 'It is not in this video. If you put it in, the video needs your OK again.',
  again: 'Make it again',
  edit: 'Open Edit',
  sound: 'Open Captions and sound',
  back: 'Go back',
  busy: 'Starting…',
  // The question before his OK (the server asks the same: src/content/waiting-edit.js).
  ask: 'Your last changes in Edit are not in this video. Approve it as it is?',
  askSound: 'Your last changes on "Captions and sound" are not in this video. Approve it as it is?',
  asIs: 'Approve as it is',
  first: 'Make it again first',
  // The line of the video on Home, and the short one in Videos.
  list: 'You changed it in Edit. Make it again, or approve it as it is.',
  listSound: 'You changed its captions or sound. Make it again, or approve it as it is.',
  chip: 'New changes in Edit',
  chipSound: 'New captions or sound',
  working: 'The app is still working on this video. Press again when that is done.',
  failed: 'The app did not start. Your changes are still in Edit. Open it and press "Next: Check" there.',
  failedSound: 'The app did not start. Your changes are still on "Captions and sound". Press the button again.',
  noAnswer: 'The app did not answer, so it may have started. Load this page again to see it.',
});
