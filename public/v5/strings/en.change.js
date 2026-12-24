// UI3 step 4: the words of "Change something" on the Review screen. Kept apart from en.js (that file is at its size limit).
// Simple English, no Hinglish, no emoji, no file paths. Reject uses the Post screen's words (en.decide.js). Pure: no imports.
export const CHANGE = Object.freeze({
  open: 'Change something',
  title: 'What do you want to change?',
  words: Object.freeze({ title: 'The words', say: 'Change a line of the script.' }),
  wordsEdit: 'Change the words in the text of your recording.',
  looks: Object.freeze({ title: 'The pictures or the video', say: 'Change the looks, shots or cuts.' }),
  reject: Object.freeze({ title: 'Reject it', say: 'Say why. It will not be posted.' }),
  foot: 'A change makes a new version, so you check it again. You are asked before anything is taken back.',
  close: 'Close',
});
