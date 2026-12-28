// The words of Check while there is no finished video to check: it is being made, it failed, it is not made yet, or something comes first
// (features/review/making.*.js). Simple English, no dash. {name} is filled in by code. Pure: no imports.
export const MAKING = Object.freeze({
  title: Object.freeze({
    making: 'Your video is being made', paused: 'Making your video is paused', failed: 'Your video was not made', notMade: 'This video is not made yet', needs: 'This video is not made yet', busy: 'The app is working on this video', workPaused: 'The work on this video is paused',
    ready: 'Your video is ready',
  }),
  list: 'What the app does',
  doneStep: 'Done:', // heard before a step with a tick
  step: Object.freeze({
    edit: 'Your edit is saved', script: 'Your script is ready', join: 'Joining your takes', voice: 'Joining the voice you picked', video: 'Making the picture and sound', check: 'Checking it',
  }),

  // being made
  ready: 'Ready in about {time}.',
  long: 'It is {time} long.',
  leave: 'You can leave this page. It shows here when it is ready, and on Home.',
  soFar: '{time} so far',
  left: '{time} so far, about {left} left',
  longer: '{time} so far. Longer than usual. It is still working.',
  about: 'about {time}',
  starts: 'Starts in a moment',
  ahead: Object.freeze({ one: 'Waits for 1 other thing the app does first', many: 'Waits for {n} other things the app does first' }),
  again: 'It stopped once. The app tries again by itself.',
  againAt: 'It stopped once. It goes on by itself at {time}.',
  paused: 'Paused',
  held: 'It goes on when you switch it back on.',
  noTime: 'The app has not made one like this here yet, so it cannot say how long it takes.',
  keepOn: 'It is made on your laptop, so keep the laptop on.', // also true on his phone
  kaggle: 'The picture is made on Kaggle, a free computer in the cloud. The app cannot say how long that takes.',
  noStop: 'It cannot be stopped now. It ends by itself.', // while it is joined or made (Settings says the same)
  stop: 'Stop',
  stopping: 'Stopping',

  // it failed, or nothing was made yet
  stopped: 'It stopped here',
  makeAgain: 'Make it again',
  checkAgain: 'Check it again',
  make: 'Make the video',
  starting: 'Starting',
  editSaved: 'Your edit is saved. Make the video, then check it here.',
  scriptReady: 'Your script is ready. Make the video, then check it here.',
  notStarted: 'It did not start. Press the button again.',
  noAnswer: 'The app did not answer. Press the button again: the video is never made twice.',

  // something comes first
  needs: Object.freeze({
    script: Object.freeze({ line: 'It has no script yet.', button: 'Open the Script screen' }),
    recording: Object.freeze({ line: 'It waits for your recording.', button: 'Open the Record screen' }),
    words: Object.freeze({ line: 'The words of your recording are not written down yet.', button: 'Open the Edit screen' }),
    clip: Object.freeze({ line: 'The photo or the clip of the person on screen is missing.', button: 'Open How it looks' }),
    plan: Object.freeze({ line: 'The app makes it after you say OK to the picture plan.', button: 'See the picture plan' }),
    voice: Object.freeze({ line: 'Its words changed, so it needs a new voice first.', button: 'Open the Make screen' }),
    animated: Object.freeze({ line: 'A video with the animated person is started on the Make screen.', button: 'Open the Make screen' }),
  }),
  hearLeave: 'You can leave this page. When it is done, "Make the video" is here.', // while a file is heard again (src/content/hears.js says for what)
  after: 'You can leave this page. It goes on here by itself.',

  // in Edit, while the app makes the video
  edit: Object.freeze({
    now: 'The app is making your video. What you change now is saved, but it is not in that video.',
    notNow: 'The app is still making this video, without your last change. When it is ready, press Next: Check again.',
    see: 'See how far it is',
  }),

  // heard when it changes, and said on the page when the video is there
  now: 'Now: {step}.',
  isReady: 'Your video is ready. Watch it once with sound.',
  watch: 'Watch it once with sound.', // while he is typing on the page it does not change under him
  show: 'Show the video',
  offline: 'The app does not answer now. This page looks again by itself.',
  restarted: 'The app was started again since you opened this page. Open the app once from its icon on your desktop, then this page goes on.',
  unpaired: 'The app does not know this phone any more. On the laptop, open "Phone access" in Settings and pair this phone again.',
});
