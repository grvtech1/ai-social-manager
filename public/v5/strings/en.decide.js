// App v5 (UI3 D1b): the words of Approve, Reject and Cancel video on the Post screen. Kept apart from en.js (that file is at its size
// limit). Same rules as en.js: simple English, no Hinglish, no emoji, no file paths. Pure: no imports. {n}, {platforms}, {why}, {stage} are
// filled in by code.
export const decide = Object.freeze({
  title: 'This video',
  approve: Object.freeze({
    title: 'Approve version {n}?',
    titleNoNo: 'Approve this version?',
    say: 'This is your OK for this exact video. Nothing is posted or scheduled by it. Posting starts only when you press the post button afterwards, and that button names the platforms and the time.',
    keep: 'Go back',
    confirm: 'Approve version {n}',
    confirmNoNo: 'Approve',
    done: 'Version {n} is approved. Choose where and when, then press the post button.',
    doneNoNo: 'This version is approved. Choose where and when, then press the post button.',
  }),
  reject: Object.freeze({
    button: 'Reject video',
    title: 'Reject this video?',
    say: 'It goes back to {stage} and will not be posted. Posts that are waiting for it are cancelled.',
    field: 'Why? The next script learns from it.',
    need: 'Write a few words: why is it rejected?',
    keep: 'Keep it',
    confirm: 'Reject video',
    done: 'This video is rejected.',
  }),
  cancel: Object.freeze({
    button: 'Cancel video',
    title: 'Cancel this video?',
    say: 'It leaves your list and posts that are waiting for it are cancelled. This cannot be undone here.',
    keep: 'Keep the video',
    confirm: 'Cancel video',
    done: 'This video is cancelled.',
  }),
  jobs: Object.freeze({
    busy: 'Reject is off while the app is working on this video. Open this screen again when it is done.',
    unknown: 'Reject is not offered: the app could not say whether it is still working on this video.',
  }),
  movedOn: 'This video has changed. Look at what it says now.',
  sent: '{platforms} may already have it. The app cannot take it back: remove it there yourself if you want it gone.',
  stopped: Object.freeze({
    rejected: 'This video was rejected. It will not be posted.',
    cancelled: 'This video was cancelled. It will not be posted.',
    head: 'Nothing to post',
    videos: 'Go to My videos',
  }),
  noOkHere: 'This version has no OK yet. Check it and approve it below.',
  saveCaption: 'Save or cancel the caption first.',
  busyElsewhere: 'Wait until the change that is on its way has finished.',
  changed: 'This video changed while the question was open, so it was closed. Look at it again.',
  maybe: 'The app did not answer, and the screen does not show the change yet. It may still go through. Look again before you try.',
  notShown: 'The app answered, but the screen does not show the change. Look at what it says now before you try again.',
  unread: 'The page could not read the video again, so it cannot say where it stands. Open this screen again to see it.',
  working: 'Working...',
});
