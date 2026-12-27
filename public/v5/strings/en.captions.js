// The words of "Captions and sound" (#/captions/<video>), for a video that speaks with the app's voice. Simple English, no dash.
export const CD = Object.freeze({
  title: 'Captions and sound',
  lead: 'Choose how the words look and what plays under the voice. The words and the voice stay as they are.',
  backMake: 'Back to Make',
  backCheck: 'Back to Check',
  loading: 'Opening the captions and the sound.',
  loadFailed: 'This could not be opened. {why}',
  retry: 'Try again',

  // the picture
  stillAlt: 'A picture of the video with the caption: {words}',
  stillAltNone: 'A picture of the video without a caption',
  paperAlt: 'A paper frame with the caption: {words}',
  stillReal: 'A picture of this video. The words stand here as they will in the video.',
  stillPaper: 'There is no picture of this video yet. This paper frame shows the size and the place of the words.',
  stillPresenter: 'The presenter is not drawn here, so this is a paper frame.',
  stillFace: 'The video may move a caption to stay clear of the face.',
  stillMoving: 'This video has large moving words from Settings. They cannot be drawn here. Pick a look to use normal captions.',
  stillHand: 'This video has a caption list made by hand. It is shown in the video as it is.',
  stillFailed: 'The picture could not be drawn. {why}',

  // captions
  captions: 'Captions',
  look: 'Look',
  size: 'Size',
  place: 'Place',
  places: Object.freeze({ auto: 'Auto', top: 'Top', middle: 'Middle', bottom: 'Bottom' }),
  placeNote: 'Auto puts the words low, clear of the app buttons.',

  // sound
  music: 'Music',
  noMusic: 'No music',
  hearOf: 'Hear {name}',
  stopOf: 'Stop {name}',
  hearing: 'Playing {name}. It stops by itself.',
  hearNote: 'Here the tune plays alone. In the video it is quieter and goes lower under the voice.',
  fades: 'Soft start and end',
  sfx: 'Effect sounds',
  levels: 'How loud',

  // save
  save: 'Save',
  saving: 'Saving.',
  nothing: 'Nothing is changed yet.',
  notYet: 'Your changes are not in the video until you press Save.',
  makes: 'Save makes one new version and a small preview of it. The full video is made after that.',
  noPreview: 'Save makes one new version. No small preview is made with this voice, because it would be paid again.',
  timeLast: 'The last small preview of this video took about {time}.',
  timeFull: 'The full video of this one took about {time}. A small preview takes less.',
  timeNone: 'The app has not timed this video yet, so it cannot say how long.',
  halfMinute: 'half a minute',
  oneMinute: '1 minute',
  minutes: '{n} minutes',
  yes: 'Yes, save',
  no: 'Keep editing',
  throwMine: 'Throw away my changes',
  thrown: 'The changes are gone. This shows the video as it is.',

  // after Save
  savedTitle: 'Saved as a new version',
  savedPreview: 'A small preview is being made now.',
  savedWaits: 'The small preview waits for {what}.',
  savedNoPreview: 'No small preview is made with this voice.',
  savedFull: 'The full video is not made yet. Make it, then look at it on Check.',
  makeFull: 'Make the full video',
  fullAsk: 'Make the full video now? You watch it on Check and tick the boxes again. If cloud work is on, the files may be sent there.',
  fullYes: 'Yes, make it',
  fullNo: 'Not now',
  makingFull: 'Making the full video now. Check shows it when it is ready.',
  toCheck: 'Go to Check',

  // changes left from before
  oldTitle: 'This video has changes that are not saved yet.',
  oldKeep: 'Keep them',
  oldThrow: 'Throw them away',
  staleText: 'The video was changed after these changes were started. Throw them away to go on.',
  moved: 'This video changed somewhere else. This is the newest.',
  changeFailed: 'That change was not saved. {why}',

  // when this screen is not the place
  blocked: 'A post of this video is on its way, so it cannot be saved now. Wait for it, or stop it on Post.',
  locked: Object.freeze({
    published: 'This video is posted already. Make a new video to change how it looks.',
    uploading: 'This video is being posted. Wait for it to finish.',
    cancelled: 'This video was cancelled.',
  }),
  onEdit: 'This video has your own recording. Its captions and sound are on Edit.',
  openEdit: 'Open Edit',
  finished: 'This is a finished video. Its captions and sound are part of the file, so they cannot be changed here.',
  openCheck: 'Open Check',
});
