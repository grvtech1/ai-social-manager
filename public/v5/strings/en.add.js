// UI3: adding videos he filmed himself: the list of files (on "Edit your recording", Record, Takes and Edit) and the page "Edit your
// recording". Simple English, no jargon. Pure: no imports. {name}, {n}, {of}, {files}, {length} and {why} are filled in by the code.
export const ADD = Object.freeze({
  one: '1 video',
  many: '{n} videos',
  total: '{files}, {length} long',
  totalLeast: '{files}, at least {length} long',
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
});
