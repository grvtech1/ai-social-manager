// UI3: what the Edit screen says about its upload: where the recording goes is said by the shared sentences (en.record.truth.js); here is what
// happened after the press, and what the page says after a reload. Simple English; {name} and {minutes} are filled by the model.
export const UP = Object.freeze({
  savedPlain: 'Saved. Nothing is sent anywhere until you start the next step.',
  startsKaggle: 'Saved. In about {minutes} the sound of your recording goes to Kaggle to find the words.',
  startsPc: 'Saved. In about {minutes} the sound of your recording is heard on this laptop to find the words.',
  startsUnknown: 'Saved. The words of your recording are found in about {minutes}.',
  waits: 'Saved, but not started. {why} Nothing was sent.',
  changed: 'Not saved. A setting changed while this page was open. Read where it goes now, then press Upload again.',
  unchecked: 'Not saved. The app could not check where your recording would go. Press Check again, then upload it.',
  consent: 'Tick the box first: this is you, or you have the person\'s written consent.',
  running: 'The app is finding your words. Your edit shows here when it is ready.',
  queued: 'Your recording is saved. Finding your words starts in about {minutes}.',
  queuedSoon: 'Your recording is saved. Finding your words starts soon.',
  start: 'Start now',
  starting: 'Starting...',
  startFailed: 'It did not start now: {why}',
  failed: 'Finding your words did not finish: {why} Press Find my words to try again.',
  noReason: 'No reason was given.',
  notStarted: 'Your recording is saved. The app has not listened to it yet.',
});
