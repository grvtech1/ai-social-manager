// App v5 (UI3 D1c): the words of "Post it now" and of the Facebook cut that waits for his OK. Kept apart from en.js (that file is at its
// size limit). Same rules as en.js: simple English, no Hinglish, no emoji, no file paths. Pure: no imports. {name}, {why} are filled in by code.
export const postExtra = Object.freeze({
  catchUp: Object.freeze({
    line: '{name} missed its time. You can still post it now.',
    button: 'Post it now',
    buttonFor: 'Post it now on {name}',
    title: 'Post it on {name} now?',
    say: 'It will be posted on {name}.',
    paused: 'Publishing is paused, so it cannot go out until publishing is turned back on.',
    keep: 'Cancel',
    confirm: 'Post it on {name}',
    working: 'Sending...',
    done: 'Queued on {name}. Your posts shows where it stands.',
    refused: 'It was not posted. {why}',
    lost: 'The app did not answer. It may have gone through: look at Your posts before you do anything else.',
    changed: 'This post changed while the question was open, so it was closed.',
  }),
  fbCut: Object.freeze({
    title: 'Facebook cut',
    watch: 'Facebook gets this shorter cut. Watch all of it before you say it is good.',
    button: 'This Facebook cut looks good',
    ask: 'Does this Facebook cut look good?',
    say: 'After this, the app can post this cut to Facebook.',
    keep: 'Cancel',
    confirm: 'Yes, it looks good',
    working: 'Saving...',
    done: 'The Facebook cut is confirmed.',
    refused: 'It was not confirmed. {why}',
    lost: 'The app did not answer. Open this screen again to see whether the cut was confirmed.',
    changed: 'The Facebook cut changed while the question was open, so it was closed.',
    row: 'The 90 s Facebook version is made but not confirmed yet. Watch it below and press This Facebook cut looks good.',
  }),
});
