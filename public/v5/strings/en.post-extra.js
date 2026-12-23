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
    unread: 'The offer could not be read again, so the question was closed. Open this screen again to see it.',
    // the line of a missed post whose Try again gave way to "Post it now"
    missedMove: 'It did not go out. Press Choose a new time to pick another time, or Post it now below.',
    missedOnly: 'It did not go out. Use Post it now below.',
  }),
  // the question before "Try again" on a missed post (no "Post it now" offered for it)
  tryMissed: Object.freeze({
    title: 'Post it on {name}?',
    say: 'It missed its time. If you say yes, the app tries to post it on {name}.',
    keep: 'Cancel',
    confirm: 'Post it on {name}',
  }),
  // While a video does not wait for his OK, Review takes none: these say what has to happen first, with no link.
  approval: Object.freeze({
    noOk: 'This version has no OK yet.',
    missed: 'It did not go out.',
    stuck: 'It will not go out until you approve the video again.',
    unknown: 'The app does not know what happened. Look at {name}.',
    heldWhy: Object.freeze({
      cover: 'The cover changed after your approval.',
      checks: 'The quality checks changed after your approval.',
      sources: 'A source changed after your approval.',
      other: 'Something changed after your approval.',
    }),
    make: 'The video has to be made and checked first. Then it can be approved.',
    checks: 'Its checks have to finish first. Then it can be approved.',
    expired: 'This video has expired. Make a new version first, then approve that.',
    published: 'A video that is already published cannot be approved again.',
    approved: 'It cannot be approved as it is. Edit the video to make a new version, then approve that.',
    notNow: 'It cannot be approved right now.',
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
