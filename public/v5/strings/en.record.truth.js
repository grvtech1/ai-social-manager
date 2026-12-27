// UI3 step 6: what leaves this laptop when a take is saved. Said before "Use this take", from the server's own answer
// (GET /api/content/:id/record-truth). Setting names are links (ui/text-links.js).
export const TRUTH = Object.freeze({
  unknown: 'The app could not check where this take would go. Look at Join recordings by themselves and the Kaggle switch in Settings before you press Use this take.',
  cameraBase: 'Use this take saves the take with this video on this laptop.',
  uploadBase: 'Uploading saves your recording with this video on this laptop.', // the Edit screen's first sentence for a camera recording
  cameraKaggle: 'About 2 minutes after your last take, the app sends only the sound to Kaggle to find the words, and deletes it there afterwards. The picture stays on this laptop. To save takes without sending any sound, switch off Join recordings by themselves in Settings.',
  cameraPc: 'The sound is heard on this laptop to find the words. Nothing is sent to Kaggle for the words.',
  cameraNowhere: 'Nothing is sent anywhere.',
  cameraRender: 'Kaggle cloud work is on, so when the joined video is made, the video with your face goes to Kaggle. To stop that, turn it off with the Kaggle switch in Settings.',
  why: Object.freeze({
    off: 'Join recordings by themselves is switched off.',
    phone: 'This page is on a phone, and takes from a phone are never sent.',
    reel: 'This video is a finished video, so the take is only kept with it.',
    locked: 'This video is approved, so it is not cut again.',
    points: 'AI Edit is set to use points, which does not start by itself.',
    noSpeech: 'Finding the words is not set up (Kaggle, or speech heard on this laptop).',
  }),
  // the Record screen says the long Kaggle sentences in short, their whole text behind "More"
  short: Object.freeze({
    cameraKaggle: 'After your last take, only the sound goes to Kaggle to find the words.',
    cameraRender: 'Kaggle cloud work is on: the joined video, with your face, goes to Kaggle.',
    voiceRender: 'Kaggle cloud work is on: the video, with your voice and any clip of you, goes to Kaggle.',
  }),
  more: 'More',
  held: 'Saved. Not sent anywhere: a setting changed while it was uploading. Read where it goes now, then choose again.', // the server found the promise broken after the file was stored
  voiceBase: 'Use this take adds your voice to this video on this laptop, and the video is made again.',
  voiceKept: 'Use this take saves your voice with this video on this laptop. The video is not made again: it is approved, a finished video, or built on a camera clip, so the voice is only kept.',
  voiceHeard: Object.freeze({
    pc: 'The app finds the words for the captions on this laptop.',
    deepgram: 'The app sends the sound to Deepgram to find the words for the captions.',
    nowhere: 'The app does not find the words for the captions (caption timing is set to estimate).',
  }),
  voiceRender: 'Kaggle cloud work is on, so when the video is made again, it goes to Kaggle with your voice and any camera clip of you. To stop that, turn it off with the Kaggle switch in Settings.',
});
