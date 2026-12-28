// UI3: what the Edit screen says about its upload: where the recording goes is said by the shared sentences (en.record.truth.js); here is what
// happened after the press, and what the page says after a reload. Simple English; {name} and {n} are filled by the model.
export const UP = Object.freeze({
  savedPlain: 'Saved. Nothing is sent anywhere until you start the next step.',
  startsKaggle: 'Saved. In about {n} minutes the sound of your recording goes to Kaggle to find the words.',
  startsPc: 'Saved. In about {n} minutes the sound of your recording is heard on this laptop to find the words.',
  startsUnknown: 'Saved. The words of your recording are found in about {n} minutes.',
  waits: 'Saved, but not started. {why} Nothing was sent.',
  checking: 'Checking where your recording would go...',
  running: 'Your recording is being transcribed. Your edit shows here when it is ready.',
  queued: 'Your recording is saved. Transcribing starts in about {n} minutes. Your edit shows here when it is ready.',
  queuedSoon: 'Your recording is saved. Transcribing starts soon. Your edit shows here when it is ready.',
  start: 'Start now',
  starting: 'Starting...',
  startFailed: 'It did not start now: {why}',
  failed: 'Transcribing did not finish: {why} Press Transcribe to try again.',
  notStarted: 'Your recording is saved. Nothing is sent until you start transcribing.',
});
