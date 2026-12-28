// Check: are his own files that he put over his words (editSettings.inserts, look `file`) in the finished video? One line for
// all of them; one that is missing, or that another picture hides in part, is named by its sentence and its file, with the
// reason. Null for a video without any.
import { fileInserts } from '../content/edit-inserts.js';
import { insertNotes } from '../content/insert-notes.js';
import { overRows, raisedIn, secondsIn, secondsOfWords, sentenceOf } from '../media/over-draw.js';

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
const HIDDEN = 0.35; // s: less than this is the edge of a cut, not a picture that hides it
const r1 = (s) => Math.round(s * 10) / 10;

export function overWordsCheck({ db, settings, version, render }) {
  const pkg = version.package;
  const inserts = fileInserts(pkg);
  if (!inserts.length) return null;
  const seen = secondsIn(render);
  const clip = pkg.presenter?.assetId ? db.get('SELECT * FROM assets WHERE id = ?', pkg.presenter.assetId) : null;
  const missing = inserts.filter((insert) => !seen(insert));
  const partly = inserts.filter((insert) => seen(insert) && secondsOfWords(clip, insert) - seen(insert) > HIDDEN);
  const line = { id: 'edit.over_words', group: 'Craft', label: 'Your clips and pictures over your words are in the video' };
  if (!missing.length && !partly.length) return { ...line, status: 'pass', detail: `${inserts.length} in this video.${inserts.some(raisedIn(render)) ? ' A print stands above you, because your face was not found.' : ''}`, fix: null };
  const notes = insertNotes({ db, settings, version, pkg, contentId: version.content_id });
  const rows = overRows(db, pkg);
  const because = (insert) => BECAUSE[notes.find((n) => n.takeId === insert.takeId && n.fromWord === insert.fromWord)?.code];
  const named = (insert) => `"${sentenceOf(pkg, insert)}" (${rows.get(insert.file.assetId)?.original_name ?? 'unknown file'})`;
  const detail = [
    ...(missing.length ? [`Not in this video: ${missing.map((insert) => `${named(insert)}: ${because(insert) ?? OLDER}.`).join(' ')}`] : []),
    ...(partly.length ? [`Only a part of it is in this video: ${partly.map((insert) => `${named(insert)}: it is seen for ${r1(seen(insert))} of ${r1(secondsOfWords(clip, insert))} s, ${because(insert) ?? 'another picture stands there'}.`).join(' ')}`] : []),
  ].join(' ');
  if (!missing.length) return { ...line, status: 'warn', detail, fix: 'Open Edit and put it on words where only you are in the picture. Then make the video again.' };
  return { ...line, status: 'fail', detail, fix: 'Open Edit and choose another file for these words, or take it off. Then make the video again.' };
}
