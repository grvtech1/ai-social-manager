// The words of Check's answer in one line and of the ways from a check to where it is put right. Kept apart from en.js (that file is at its
// size limit). Simple English, no Hinglish, no emoji. Pure: no imports.
export const VERDICT = Object.freeze({
  stops: Object.freeze({ one: '1 thing stops it', many: '{n} things stop it' }),
  look: Object.freeze({ one: '1 thing to look at', many: '{n} things to look at' }),
  both: '{stops}, {n} more to look at',
  ready: 'Ready to post',
  readyWithout: 'Ready to post, without your last change', // a change of his waits: it is not in this video
  notYet: 'Not ready yet: see what Approve asks for', // the report failed and no line here says why
  readySay: 'The app found nothing wrong. Watch it once, then approve it.',
  readySame: 'Nothing new to look at. Watch it once, then approve it.', // only the small notes below
  small: Object.freeze({ one: '1 small note, same as your last videos', many: '{n} small notes, same as your last videos' }),
  quiet: 'Look for yourself',
});

export const WAYS = Object.freeze({
  edit: 'Open it in Edit',
  script: 'Open the script',
  pictures: 'Open the pictures',
  captions: 'Open the captions',
  post: 'Open the post words',
  facebook: 'Open the Facebook version',
});

// On Edit, beside the length: what the name of his series says about it.
export const PROMISE = Object.freeze({ series: 'Your series "{name}" says {seconds} s at most.' });
