// Polish round: the Make screen while nothing is made (three ways to make the video), the voice row of his own recording and the
// words for Next and Edit. Their own file: en.js is at its size limit. Simple English. Data only, no imports.
export const WAYS = Object.freeze({
  question: 'How do you want to make it?',
  state: 'Nothing is made yet. Your script has {lines}, about {s} seconds.',
  stateShort: 'Nothing is made yet.',
  oneLine: '1 line',
  manyLines: '{n} lines',
  fits: 'Your script is written for this',
  or: 'Or go shot by shot',
  record: Object.freeze({
    name: 'Record yourself',
    what: 'You read the lines, one by one. The app takes out the pauses.',
    cost: 'Free. About {s} seconds of reading.',
    free: 'Free.',
    go: 'Open the recorder',
  }),
  voice: Object.freeze({
    name: 'An AI voice',
    what: 'The app speaks your lines and makes the pictures. Your face is not in it.',
    cost: 'Next you see each voice with its time and cost. A paid voice is never picked for you.',
    go: 'Choose a voice',
  }),
  animated: Object.freeze({
    name: 'The animated presenter',
    what: 'The drawn presenter speaks your lines with the voice this video has.',
    go: 'Use the presenter',
    recordVoice: 'Record your voice',
  }),
  goShot: 'Go to shot {n}',
  restClip: 'Shot {n} is an AI clip: it is made on Kaggle and uses your free hours there.', // under Make the rest, when it would start one
  own: 'Your own voice, from your recording',
  ownShort: 'Your voice',
  clipVoice: 'The voice in your clip',
  ownLater: 'Your own voice comes with your recording',
  avatarLater: 'The voice comes with your avatar clip',
  inNoLook: '{lines}, no look yet', // what the folded "Or go shot by shot" holds
  inSomeLook: '{lines}, {n} with no look yet',
  inAllLook: '{lines}, each with a look',
  working: 'The app is working on this video now.',
  hasScript: 'Your script has {lines}, about {s} seconds.',
  nextEdit: 'Next: Edit',
  editIfYouLike: 'Edit, if you like',
});
