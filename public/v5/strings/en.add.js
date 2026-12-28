// UI3: adding videos he filmed himself: the list of files (on "Edit your recording", Record, Takes and Edit) and the page "Edit your
// recording". Simple English, no jargon. Pure: no imports. {name}, {n}, {of}, {files}, {length}, {why} and {go} are filled in by the code.
export const ADD = Object.freeze({
  // before a file
  drop: 'Drop your videos here',
  choose: 'Choose videos',
  kinds: 'MP4, MOV or WEBM. Several takes are fine.',
  letGo: 'Let go to add your videos',
  phone: 'This starts on the laptop. Open the app there to add your videos.',
  // the list
  one: '1 video',
  many: '{n} videos',
  total: '{files}, {length} long',
  totalLeast: '{files}, at least {length} long',
  order: 'In the order you filmed them',
  more: 'Add more',
  out: 'Leave it out',
  outName: 'Leave out {name}',
  again: 'Try again',
  againName: 'Try {name} again',
  savedRow: 'Saved',
  late: 'Saved later, so it comes after the others.',
  noPicture: 'No picture: this browser cannot show it. The app tries to read it when it saves it.',
  noPictureSaved: 'No picture: this browser cannot show it. The app can read it.',
  saving: 'Saving {n} of {of}',
  checking: 'Checking the file',
  left: Object.freeze({
    type: '{name} is not an MP4, MOV or WEBM video.',
    big: '{name} is larger than 2 GB.',
    empty: '{name} is empty.',
    twice: '{name} is already in the list.',
    many: '{name} does not fit in: a video takes 30 files at most.',
    manyMore: '{n} files do not fit in: a video takes 30 files at most.',
  }),
  leftOk: 'OK',
  problems: Object.freeze({
    full: 'Not saved: this laptop has no room for it. Free some space, then try again.',
    tooBig: 'Not saved: it is larger than 2 GB.',
    offline: 'Not saved: the app did not answer. Check that it is running, then try again.',
    fault: 'Not saved: something went wrong in the app.',
    phone: 'Not saved: adding videos only works on the laptop.',
    unreadable: 'Not saved: the app cannot read this file. Copy it from the phone again, then add the new copy.',
    failed: 'Not saved: {why}',
  }),
  // before the button, and beside it
  whereWait: 'Checking where your videos would go...',
  whereAgain: 'Check again',
  needFiles: 'Choose your videos first.',
  needTick: 'Tick the box first.',
  keepOpen: 'Keep this page open until they are saved.',
  // the button of files for a video that is there
  saveOne: 'Save this video',
  saveMany: 'Save {n} videos',
  done: 'Done',
  // what a press came to
  notes: Object.freeze({
    busy: 'Wait until these are saved, then add more.',
    changed: 'A setting changed, so nothing more was sent. Read where your videos go now, tick the box again, then press {go}.',
    unchecked: 'Nothing was sent: the app could not check where your videos would go. Press Check again.',
    none: 'Nothing was saved. The reason stands beside each video.',
    some: 'Saved: {n} of {of}. Try the others again, or leave them out.',
    someOne: 'Saved: {n} of {of}. Try the other one again, or leave it out.',
  }),
  // the ways to it from other screens
  filmed: 'Already filmed it?',
  filmedWhat: 'Add your videos. The app makes a first edit that you can change.',
  // the part on a sheet of its own (Takes, Record)
  sheet: 'Add videos you filmed',
  // leaving the page, or closing that sheet, while files are on their way
  leave: Object.freeze({
    title: 'Your videos are still being saved',
    one: '1 video is not saved yet. If you leave now, it is not added.',
    many: '{n} videos are not saved yet. If you leave now, they are not added.',
    stay: 'Keep saving',
    go: 'Leave',
  }),
  // the page "Edit your recording"
  page: Object.freeze({
    title: 'Edit your recording',
    line: 'Add what you filmed. The app writes down your words, takes out repeats and slips, and makes a first edit that you can change.',
    about: 'What is it about?',
    aboutHint: 'It is only a name: you can change it on Post, or leave it empty.',
    aboutNames: 'Names you write here are spelled right in your words',
    go: 'Start my edit',
    goOne: 'Go on with 1 video',
    goMany: 'Go on with {n} videos',
    starting: 'Starting your edit',
  }),
});
