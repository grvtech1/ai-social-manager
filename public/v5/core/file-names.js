// A file name of the app's own working folder (a take, a shot, a cover) means nothing to him. A reason the server sends that names one is
// replaced by plain words (the note and its Undo stay); his own words (lines, hooks, titles) never go through this.
const FILE_NAME = /[\w-]+\.(?:mp4|mov|webm|mkv|png|jpe?g|webp|gif|wav|mp3|m4a|srt|vtt|mjs)\b/i;

export const withoutFileNames = (text) => (FILE_NAME.test(text) ? 'The AI chose this.' : text);
