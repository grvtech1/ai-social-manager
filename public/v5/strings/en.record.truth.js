// UI3 step 6: what leaves this laptop when a take is saved. Said before "Use this take", from the server's own answer
// (GET /api/content/:id/record-truth). Setting names are links (ui/text-links.js).
export const TRUTH = Object.freeze({
  unknown: 'The app could not check where this take would go. Look at Join recordings by themselves and the Kaggle switch in Settings before you press Use this take.',
  cameraBase: 'Use this take saves the take with this video on this laptop.',
  uploadBase: 'Uploading saves your recording with this video on this laptop.', // the Edit screen's first sentence for a camera recording
  addBase: 'Your videos are saved with this video on this laptop.', // the first sentence for files he adds to a video that is there
  addUnknown: 'The app could not check where your videos would go, so nothing is sent yet.',
  // "Edit your recording" (files that make a new video): one sentence each for the sound, the words and the video. "words" by who reads them.
  fresh: Object.freeze({
    sound: Object.freeze({
      kaggle: 'The sound goes to Kaggle to find your words. It is deleted there afterwards.',
      pc: 'The sound is heard on this laptop to find your words.',
      nowhere: 'The sound is not sent to find your words, so your edit does not start by itself.',
    }),
    words: Object.freeze({
      google: 'The words go to Google\'s free AI, as text only.',
      here: 'The words are read by the AI on this laptop.',
      none: 'The words are not sent to an AI. The app uses simple rules.',
    }),
    video: Object.freeze({
      here: 'The video is made on this laptop.',
      kaggle: 'The video, with your face, goes to Kaggle when your edit is made into a video.',
    }),
    change: 'To change this, use the Kaggle switch in Settings.',
  }),
  // said last, only while it is on: a video that is ready goes to Telegram, and the backup copies every file
  review: 'When the video is ready to check, it goes to your Telegram (over 50 MB: only its cover).',
  copied: 'A backup copy goes to your backup folder, which may be online (such as Google Drive).',
  cameraKaggle: 'About 2 minutes after your last take, the app sends only the sound to Kaggle to find the words, and deletes it there afterwards. The picture is not sent for this. To save takes without sending any sound, switch off Join recordings by themselves in Settings.',
  cameraPc: 'The sound is heard on this laptop to find the words. Nothing is sent to Kaggle for the words.',
  cameraNowhere: 'Nothing is sent anywhere.',
  cameraNoCloud: 'Nothing is sent to Kaggle.', // the same while Telegram review or a backup folder is on
  cameraRender: 'Kaggle cloud work is on, so when the joined video is made, the video with your face goes to Kaggle. To stop that, turn it off with the Kaggle switch in Settings.',
  why: Object.freeze({
    off: 'Join recordings by themselves is switched off.',
    phone: 'This page is on a phone, and the app does not find the words of takes from a phone by itself.',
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
