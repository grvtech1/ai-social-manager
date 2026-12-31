// Notes on a finished video (src/content/video-notes.js): by time, at most 100 open, one per press, about one version, never lost to a
// new version or render, and answered "Fixed" or "Still there". All videos and words here are made up.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addNote, answerNote, changeNote, MAX_OPEN, openNotes, removeNote } from '../src/content/video-notes.js';
import { addRender, finishedVideo, newVersion } from './video-notes-helpers.js';
import { feedbackFor, tagCounts } from '../src/learning/ledger.js';
import { currentVersion, getItem } from '../src/content/store.js';

let n = 0;
const key = () => `press-key-${++n}`;
const add = (db, v, second, text, extra = {}) => addNote(db, v.contentId, { versionId: v.versionId, second, text, key: key(), ...extra });
const rows = (db) => db.all("SELECT * FROM feedback WHERE source = 'note'");
const texts = (db, id) => openNotes(db, id).map((x) => x.text);
const refused = (code, status) => (err) => err.code === code && err.status === status;

test('a note keeps its second, version and the sentence said then; the list stands by time', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  add(db, v, 14.5, 'Say the name slower');
  add(db, v, 3, 'The button should be green');
  const list = openNotes(db, v.contentId);
  assert.deepEqual(list.map((x) => [x.second, x.text, x.versionNo, x.versionId]), [[3, 'The button should be green', 1, v.versionId], [14.5, 'Say the name slower', 1, v.versionId]]);
  assert.equal(list[0].said, 'Open the settings page.');
  assert.equal(list[0].saidHow, 'script');
  assert.equal(list[1].said, 'Then press save.');
  assert.equal(list[0].renderId, v.renderId);
});

test('the sentence comes from the caption file when there is one', () => {
  const db = freshDb();
  const v = finishedVideo(db, { srt: '1\n00:00:00,000 --> 00:00:04,000\nPehle settings kholo.\n\n2\n00:00:04,000 --> 00:00:08,000\nPhir save dabao.\n' });
  add(db, v, 5, 'Too fast here');
  assert.deepEqual([openNotes(db, v.contentId)[0].said, openNotes(db, v.contentId)[0].saidHow], ['Phir save dabao.', 'captions']);
});

test('the version must be this video’s, the second inside its length, and there must be a finished video', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const other = finishedVideo(db, { title: 'Another made-up video' });
  assert.throws(() => add(db, v, 3, 'x', { versionId: other.versionId }), refused('not_found', 404));
  assert.throws(() => add(db, v, 24.01, 'x'), refused('validation_failed', 422));
  assert.throws(() => add(db, v, -0.1, 'x'), refused('validation_failed', 422));
  assert.throws(() => add(db, v, Number.NaN, 'x'), refused('validation_failed', 422));
  assert.throws(() => addNote(db, 'cnt_missing', { versionId: v.versionId, second: 1, text: 'x', key: key() }), refused('not_found', 404));
  const unmade = finishedVideo(db, { title: 'A third', finished: false });
  assert.throws(() => add(db, unmade, 1, 'x'), refused('conflict', 409));
  assert.equal(rows(db).length, 0);
  add(db, v, 24, 'the very last frame is allowed');
  assert.equal(rows(db).length, 1);
});

test('a double press saves one note; a second try with newer words keeps the newer words', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const press = { versionId: v.versionId, second: 4, text: 'first words', key: 'the-same-press' };
  const a = addNote(db, v.contentId, press);
  const b = addNote(db, v.contentId, press);
  assert.equal(a.id, b.id);
  const c = addNote(db, v.contentId, { ...press, text: 'better words', sent: ['first words'] });
  assert.equal(c.id, a.id);
  assert.deepEqual(texts(db, v.contentId), ['better words']);
  assert.equal(rows(db).length, 1);
});

test('at most 100 open notes on one video', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const made = Array.from({ length: MAX_OPEN }, (_, i) => add(db, v, 1, `note ${i}`));
  assert.equal(MAX_OPEN, 100);
  assert.throws(() => add(db, v, 2, 'one too many'), refused('notes_full', 409));
  removeNote(db, v.contentId, made[0].id);
  add(db, v, 2, 'there is room again');
  assert.equal(openNotes(db, v.contentId).length, 100);
});

test('he changes a note and removes one; another video’s note can be neither', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const other = finishedVideo(db, { title: 'Another made-up video' });
  const mine = add(db, v, 3, 'old words');
  changeNote(db, v.contentId, mine.id, 'new words');
  assert.deepEqual(texts(db, v.contentId), ['new words']);
  assert.equal(openNotes(db, v.contentId)[0].second, 3, 'the second stays');
  assert.throws(() => changeNote(db, other.contentId, mine.id, 'taken'), refused('not_found', 404));
  assert.throws(() => removeNote(db, other.contentId, mine.id), refused('not_found', 404));
  assert.deepEqual(texts(db, v.contentId), ['new words']);
  removeNote(db, v.contentId, mine.id);
  assert.deepEqual(texts(db, v.contentId), []);
  removeNote(db, v.contentId, mine.id); // the second press of a double press: nothing to do, no error
});

test('a new version or a new render deletes no note: it stays a note of the video it was written on', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  add(db, v, 3, 'about the first cut');
  addRender(db, v.contentId, v.versionId);
  newVersion(db, v.contentId);
  const [note] = openNotes(db, v.contentId);
  assert.deepEqual([note.text, note.versionId, note.versionNo, note.renderId], ['about the first cut', v.versionId, 1, v.renderId]);
});

test('"Fixed" closes an older note; "Still there" carries it to the new video at the second he is at, once', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const done = add(db, v, 3, 'fix the colour');
  const left = add(db, v, 12, 'say it slower');
  const next = newVersion(db, v.contentId, { seconds: 30 });
  answerNote(db, v.contentId, done.id, { answer: 'fixed', versionId: next.versionId });
  answerNote(db, v.contentId, left.id, { answer: 'still', versionId: next.versionId, second: 17.5 });
  answerNote(db, v.contentId, left.id, { answer: 'still', versionId: next.versionId, second: 19 }); // double press
  const list = openNotes(db, v.contentId);
  assert.deepEqual(list.map((x) => [x.text, x.second, x.versionNo]), [['say it slower', 17.5, 2]]);
  assert.equal(list[0].said, 'That is the whole trick.');
  assert.equal(rows(db).length, 3, 'the old notes are kept, answered');
  assert.equal(rows(db).filter((r) => JSON.parse(r.detail_json).state === 'open').length, 1);
});

test('only an older note can be answered, only with the newest video on screen, and only inside its length', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const old = add(db, v, 3, 'fix the colour');
  assert.throws(() => answerNote(db, v.contentId, old.id, { answer: 'fixed', versionId: v.versionId }), refused('conflict', 409));
  const next = newVersion(db, v.contentId, { seconds: 10 });
  assert.throws(() => answerNote(db, v.contentId, old.id, { answer: 'still', versionId: v.versionId, second: 2 }), refused('version_stale', 409));
  assert.throws(() => answerNote(db, v.contentId, old.id, { answer: 'still', versionId: next.versionId, second: 11 }), refused('validation_failed', 422));
  assert.throws(() => answerNote(db, finishedVideo(db).contentId, old.id, { answer: 'fixed', versionId: next.versionId }), refused('not_found', 404));
  assert.deepEqual(texts(db, v.contentId), ['fix the colour']);
});

test('a note ticks nothing, approves nothing and is no part of what the app learns from', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const before = getItem(db, v.contentId);
  add(db, v, 3, 'bahut fast hai, slow karo');
  const after = getItem(db, v.contentId);
  assert.deepEqual([after.state, after.approved_version_id, after.current_version_id], [before.state, before.approved_version_id, currentVersion(db, v.contentId).id]);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals').n, 0);
  assert.deepEqual(feedbackFor(db, v.contentId), [], 'the old "Feedback" box does not list notes');
  assert.deepEqual(tagCounts(db), {});
  assert.equal(rows(db)[0].tags_json, '[]');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE COALESCE(details_json, '') LIKE '%slow karo%'").n, 0, 'his words are in no log');
});

test('a retry after a lost answer keeps what he sees now: the newer second, its sentence and the video', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const press = { versionId: v.versionId, second: 4, text: 'first words', key: 'the-same-press' };
  const a = addNote(db, v.contentId, press);
  const b = addNote(db, v.contentId, { ...press, second: 12 });
  assert.equal(b.id, a.id);
  assert.deepEqual(openNotes(db, v.contentId).map((x) => [x.second, x.said]), [[12, 'Type a made up name.']]);
  const next = newVersion(db, v.contentId);
  addNote(db, v.contentId, { ...press, versionId: next.versionId, renderId: next.renderId, second: 3 });
  assert.deepEqual(openNotes(db, v.contentId).map((x) => [x.second, x.versionNo, x.renderId]), [[3, 2, next.renderId]]);
});

test('a kept draft never writes over a note that says something else by now: his words become a second note', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const press = { versionId: v.versionId, second: 4, key: 'the-same-press' };
  // the other tab saved its words of the same draft
  addNote(db, v.contentId, { ...press, text: 'said in the other tab' });
  const second = addNote(db, v.contentId, { ...press, text: 'typed here' });
  assert.deepEqual(texts(db, v.contentId), ['said in the other tab', 'typed here']);
  assert.equal(addNote(db, v.contentId, { ...press, text: 'typed here, longer', sent: ['typed here'] }).id, second.id, 'and a retry of that one is still that one');
  assert.deepEqual(texts(db, v.contentId), ['said in the other tab', 'typed here, longer']);
  // saved, the answer was lost, then he changed the note in the list: an old Save does not bring the first words back over it
  const lost = addNote(db, v.contentId, { ...press, key: 'another-press', second: 9, text: 'first words' });
  changeNote(db, v.contentId, lost.id, 'changed in the list');
  addNote(db, v.contentId, { ...press, key: 'another-press', second: 9, text: 'first words', sent: ['first words'] });
  assert.deepEqual(texts(db, v.contentId).slice(2), ['changed in the list', 'first words']);
  // two tries that never came back: whichever of them arrived is the one meant
  const one = addNote(db, v.contentId, { ...press, key: 'third-press', second: 12, text: 'try one' });
  assert.equal(addNote(db, v.contentId, { ...press, key: 'third-press', second: 12, text: 'try three', sent: ['try one', 'try two'] }).id, one.id);
});

test('new words for the title or the caption give the same film again: its notes stay notes of the video on Check', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const late = add(db, v, 14, 'on the film');
  const words = newVersion(db, v.contentId, { sha: v.sha });
  add(db, v, 3, 'typed on it now', { versionId: words.versionId, renderId: words.renderId });
  assert.deepEqual(openNotes(db, v.contentId).map((x) => [x.second, x.versionId, x.versionNo, x.renderId]), [[3, words.versionId, 2, words.renderId], [14, words.versionId, 2, words.renderId]]);
  assert.throws(() => answerNote(db, v.contentId, late.id, { answer: 'fixed', versionId: words.versionId, renderId: words.renderId }), refused('conflict', 409));
  const next = newVersion(db, v.contentId);
  assert.deepEqual(openNotes(db, v.contentId).map((x) => [x.second, x.versionNo]), [[3, 2], [14, 1]], 'another film: both are of an earlier one');
  answerNote(db, v.contentId, late.id, { answer: 'fixed', versionId: next.versionId });
  assert.deepEqual(texts(db, v.contentId), ['typed on it now']);
});

test('"Fixed" can be taken back; a note that was carried over or never answered stays as it is', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const done = add(db, v, 3, 'fix the colour');
  const left = add(db, v, 12, 'say it slower');
  const next = newVersion(db, v.contentId);
  const on = { versionId: next.versionId, renderId: next.renderId };
  answerNote(db, v.contentId, done.id, { answer: 'fixed', ...on });
  assert.deepEqual(texts(db, v.contentId), ['say it slower']);
  answerNote(db, v.contentId, done.id, { answer: 'undo', ...on });
  answerNote(db, v.contentId, done.id, { answer: 'undo', ...on }); // double press
  assert.deepEqual(openNotes(db, v.contentId).map((x) => [x.id, x.second, x.versionNo]), [[done.id, 3, 1], [left.id, 12, 1]], 'open again, as it was');
  assert.equal('answeredOn' in JSON.parse(rows(db).find((r) => r.id === done.id).detail_json), false);
  answerNote(db, v.contentId, left.id, { answer: 'still', second: 8, ...on });
  assert.throws(() => answerNote(db, v.contentId, left.id, { answer: 'undo', ...on }), refused('conflict', 409), 'it lives on in the note it was carried to');
  assert.equal(openNotes(db, v.contentId).length, 2);
});

test('a retry of a note that was answered meanwhile is a new note, not thrown away', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const press = { versionId: v.versionId, second: 4, text: 'first words', key: 'the-same-press' };
  const a = addNote(db, v.contentId, press);
  const next = newVersion(db, v.contentId);
  answerNote(db, v.contentId, a.id, { answer: 'fixed', versionId: next.versionId });
  const again = { ...press, text: 'words he typed after the lost answer' };
  const c = addNote(db, v.contentId, again);
  assert.notEqual(c.id, a.id);
  assert.equal(addNote(db, v.contentId, again).id, c.id, 'still one note for a double press');
  assert.deepEqual(texts(db, v.contentId), ['words he typed after the lost answer']);
  assert.equal(rows(db).length, 2);
});

test('the same version made again is another video: a note stays with the file he watched, and is answered on the new one', () => {
  const db = freshDb();
  const v = finishedVideo(db);
  const old = add(db, v, 3, 'on the first file');
  const again = addRender(db, v.contentId, v.versionId);
  add(db, v, 5, 'typed while the first file played', { renderId: v.renderId }); // saved after the new file came
  assert.deepEqual(openNotes(db, v.contentId).map((x) => [x.second, x.renderId]), [[3, v.renderId], [5, v.renderId]]);
  assert.throws(() => answerNote(db, v.contentId, old.id, { answer: 'fixed', versionId: v.versionId, renderId: v.renderId }), refused('version_stale', 409));
  answerNote(db, v.contentId, old.id, { answer: 'still', versionId: v.versionId, renderId: again.renderId, second: 4 });
  assert.deepEqual(openNotes(db, v.contentId).map((x) => [x.text, x.renderId]), [['on the first file', again.renderId], ['typed while the first file played', v.renderId]]);
  const other = finishedVideo(db, { title: 'Another made-up video' });
  assert.throws(() => add(db, v, 3, 'x', { renderId: other.renderId }), refused('conflict', 409));
});
