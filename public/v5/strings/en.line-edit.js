import { REMAKE } from './en.remake.js';

// UI3 step 4: the words of the hand edit of one script line (Script screen). Simple English.
// The question before saving says what the save does to the video and its voice, by the kind of voice the server named (lineVoice in the
// looks answer, src/content/line-edit-voice.js). A kind it does not know is read as paid: the strongest warning.
export const LINE_EDIT = Object.freeze({
  open: 'Edit words',
  openAria: 'Edit the words of line {n}',
  hookLine: 'To change line 1, pick another hook.',
  ownVoice: 'This video uses your recording. Change it in Edit.',
  baked: REMAKE.imported, // a finished file: the Review panel's own sentence
  label: 'Words for line {n}',
  help: 'Only this line changes. Other lines stay as they are.',
  save: 'Save words',
  keep: 'Keep old words',
  tooShort: 'Write a few words.',
  tooLong: 'Use {max} letters at most.',
  hidden: 'These words hold a hidden character. Remove it and try again.',
  confirm: Object.freeze({
    title: 'Save these words?',
    free: 'This makes a new version, and the video is made again. The voice of the whole video is made again.',
    paid: 'This makes a new version, and the video is made again. The voice of the whole video may be made again with a paid voice service. That costs credits.',
    stored: 'This makes a new version. If the saved AI voice no longer matches the new words, the video is not made again yet. To make a new voice, open this video in the older app, choose AI voice video and press Start. That can use cloud time. It also takes your presenter off the video and plans the pictures again, so some may change.',
    animated: 'This makes a new version, but the video is not made again yet. The old voice would still be used, so make a new voice first: open this video in the older app, choose AI voice video and press Start. Then press Make animated video. A new voice also takes your presenter off the video and plans the pictures again, so some may change.',
    waiting: 'This makes a new version. The video is made once you add what it is waiting for.',
    approved: ' The OK is taken back. The video needs a new OK.',
    scheduled: ' Your scheduled post will stop.',
    yes: 'Save the new words',
    no: 'Keep the old words',
  }),
  saved: 'Words saved. The video is being made again.',
  held: 'Words saved. The video is not made again yet. It waits for {what}.',
  okBack: ' The OK is taken back.',
  postStopped: ' Your scheduled post was stopped.',
  postsStopped: ' {n} scheduled posts were stopped.',
  dropped: ' These no longer match the new words and were left out: {names}.',
  same: 'These words are already in the script.',
});
