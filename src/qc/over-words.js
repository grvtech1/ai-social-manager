// Check: are his own files that he put over his words (editSettings.inserts, look `file`) in the finished video? One line for
// all of them; one that is missing is named by its sentence and its file, with the reason. Null for a video without any.
import { fileInserts } from '../content/edit-inserts.js';
import { insertNotes } from '../content/insert-notes.js';
import { drawnIn, overRows, sentenceOf } from '../media/over-draw.js';

// The codes of insert-notes.js. None of them: the video on disk was made before he chose or changed it.
const BECAUSE = Object.freeze({
  'file-gone': 'the file is gone from this computer',
  'take-gone': 'its take is gone',
  'line-out': 'the sentence is not in the video',
  'all-cut': 'each of its words is cut',
  'no-geometry': 'the takes have to be joined again first',
  'split-video': 'the video is split: you and a clip, one above the other',
  split: 'the video is split there',
  'cold-open': 'your opening clip plays there',
  'cta-card': 'the card at the end stands there',
  opening: 'the first second stays with you',
});
const OLDER = 'this video was made before you chose it';

export function overWordsCheck({ db, settings, version, render }) {
  const pkg = version.package;
  const inserts = fileInserts(pkg);
  if (!inserts.length) return null;
  const shown = drawnIn(render);
  const missing = inserts.filter((insert) => !shown(insert));
  const line = { id: 'edit.over_words', group: 'Craft', label: 'Your clips and pictures over your words are in the video' };
  if (!missing.length) return { ...line, status: 'pass', detail: `${inserts.length} in this video.`, fix: null };
  const notes = insertNotes({ db, settings, version, pkg, contentId: version.content_id });
  const rows = overRows(db, pkg);
  const named = missing.map((insert) => {
    const code = notes.find((n) => n.takeId === insert.takeId && n.fromWord === insert.fromWord)?.code;
    return `"${sentenceOf(pkg, insert)}" (${rows.get(insert.file.assetId)?.original_name ?? 'unknown file'}): ${BECAUSE[code] ?? OLDER}.`;
  });
  return { ...line, status: 'fail', detail: `Not in this video: ${named.join(' ')}`, fix: 'Open Edit and choose another file for these words, or take it off. Then make the video again.' };
}
