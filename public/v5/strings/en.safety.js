// App v5: the words of Settings > Safety (UI3 slice B1): the emergency stop, the four pause switches and the background work line.
// Kept apart from en.js (800-line cap) and from en.settings.js. The sentences follow the older screen's own words (strings settingsA.system),
// said in simple English. Same rules as en.js: plain words, no jargon, no emoji. Pure: no imports. {job} is filled in by code.
export const safety = Object.freeze({
  loading: 'Reading the state of the app…',
  readFailed: 'The state of the app could not be read. Nothing was changed.',
  retry: 'Try again',
  reload: 'Reload page', // for a page that is out of date: reading again would only meet the same refusal
  onlyLaptop: 'Only on the laptop', // why Release and a switch that resumes cannot be pressed on a phone
  phoneLine: 'On a phone you can stop or pause. Releasing the stop and switching a part back on is only possible on the laptop.',
  summary: Object.freeze({
    stopped: 'Posting is stopped. Nothing goes out.',
    paused: 'Some parts of the app are paused.',
    running: 'Everything is running.',
    check: 'Nothing is stopped or paused, but check the background work below.',
  }),
  estop: Object.freeze({
    title: 'Emergency stop',
    on: 'Stopped',
    off: 'Not stopped',
    scopeOff: 'Stops all posting at once. Nothing goes out, and uploads in progress pause until you release the stop.',
    scopeOn: 'Posting is stopped. Nothing goes out, and uploads in progress are paused. Release the stop when you want posting to carry on.',
    scopeUnknown: 'The state of the app is not known right now, so only the stop is offered. Releasing the stop and switching parts back on need the state first.',
    stopButton: 'Stop all posting',
    releaseButton: 'Release the stop',
    stopTitle: 'Stop all posting?',
    stopBody: 'Nothing will be posted anywhere until you release the stop. Uploads in progress will pause.',
    stopConfirm: 'Stop all posting',
    releaseTitle: 'Release the emergency stop?',
    releaseBody: 'Paused posting will carry on, and planned posts can go out again.',
    releaseConfirm: 'Release the stop',
    cancel: 'Cancel',
  }),
  pauses: Object.freeze({
    title: 'Pause parts of the app',
    sub: 'Turn a switch off to pause that part. On means it is running.',
    names: Object.freeze({ worker: 'Background work', scheduler: 'Scheduled work', paidGeneration: 'Paid AI and voice', publishing: 'Posting' }),
    scope: Object.freeze({
      worker: 'Holds every background job, such as making videos and posting, until you switch it back on.',
      scheduler: 'Holds the timed jobs: research, drafts, backups and reports. Work you start yourself still runs.',
      paidGeneration: 'Holds paid AI and voice work, so nothing that costs money is started.',
      publishing: 'Holds posts back. Nothing is posted, and uploads in progress pause.',
    }),
  }),
  worker: Object.freeze({
    title: 'Background work',
    paused: 'Background work is paused. Nothing runs until you switch it back on.',
    notRunning: 'Background work is not running.',
    unknown: 'The app did not say whether background work is running.',
    problem: 'Background work has a problem.',
    busy: 'Working on {job} now.',
    idle: 'Running. Nothing to do right now.',
    jobs: Object.freeze({ posting: 'a post', script: 'a script', video: 'a video', backup: 'a backup', research: 'research', comments: 'comments', other: 'a background job' }),
  }),
  said: Object.freeze({
    stopped: 'Posting is stopped.',
    released: 'The stop is released. Posting can go out again.',
    paused: '{what} is paused.',
    resumed: '{what} is running again.',
    changedElsewhere: 'The state changed while you were here. What is shown now is the current state.',
  }),
  errors: Object.freeze({
    laptop: 'Only on the laptop. Nothing was changed.',
    stale: 'This page is out of date. Reload it, then try again.',
    offline: 'The app did not answer. What is shown is the state the app reports now.',
    other: 'The app did not accept this change. What is shown is the state the app reports now.',
    unread: 'The change may have gone through, but the state could not be read. Try again to see it.',
  }),
});
