// While a file of his is heard again the finished video waits for it, and the app says for what and how long: Check, the refusal and the list Home reads
// say the same sentence. His own edit is never changed by a hearing, so nothing waits then. Made-up files.
import './helpers.js'; // first: it gives this test a data folder of its own
import test from 'node:test';
import assert from 'node:assert/strict';
import { hearings, hearsFor } from '../src/content/hears.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { makingOf } from '../src/content/making.js';
import { makeVideo } from '../src/content/make-video.js';
import { currentVersion, listContent } from '../src/content/store.js';
import { updateOps } from '../src/core/settings.js';
import { nowIso } from '../src/core/util.js';
import { enqueue } from '../src/jobs/queue.js';
import { listExtras } from '../src/web/content-list.js';
import { paths } from '../src/config.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';
import { addFile } from './heard-here-helpers.js';

/** His edit (one heard take), and a second file whose hearing failed. */
function video() {
  const v = { ...recordingVideo() };
  const b = addFile({ db: v.db, contentId: v.id }, 'b.mp4', { notHeard: { why: 'late' } });
  return { ...v, b };
}
const hear = (v, payload = { again: [v.b] }) => enqueue(v.db, { type: 'takes.transcribe', payload: { contentId: v.id, ...payload }, idempotencyKey: `takes.transcribe:${v.id}`, allowRepeat: true, maxAttempts: 1 });
function running(v, job, progress, secondsAgo = 0) {
  const at = new Date(Date.now() - secondsAgo * 1000).toISOString();
  v.db.run("UPDATE jobs SET status = 'running', started_at = ? WHERE id = ?", at, job.id);
  if (progress) v.db.run("INSERT INTO job_events (job_id, at, level, message, data_json) VALUES (?, ?, 'info', 'hears', ?)", job.id, at, JSON.stringify({ progress }));
}
const says = (v) => makingOf(v.db, v.settings, v.id).says;
const inList = (v) => listExtras(v.db, listContent(v.db), paths.data).find((i) => i.id === v.id).hears;

test('it names the file and the minutes when they are known; Check, the refusal and the list say the same', () => {
  const v = video();
  const job = hear(v);
  assert.equal(says(v), 'The app listens to b.mp4 again next. Your edit gets it when that is done.');
  running(v, job, { step: 'hear', where: 'here', file: 1, files: 1, sound: 100, ahead: 0, speed: 1.7 });
  const line = 'The app is listening to b.mp4 again. Your edit gets it when that is done, about 3 min.';
  assert.deepEqual([says(v), inList(v)], [line, line]);
  assert.throws(() => makeVideo(v.db, v.settings, v.id), (err) => err.status === 409 && err.message === line);
  assert.equal(v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type IN ('takes.join', 'content.render')").n, 0);
});

test('no minutes: Kaggle, or it takes longer than it should; then the edit is made', () => {
  const v = video();
  const job = hear(v);
  running(v, job, { step: 'hear', where: 'kaggle' });
  assert.equal(says(v), 'The app is listening to b.mp4 again. Your edit gets it when that is done.');
  running(v, job, { step: 'edit' });
  assert.equal(says(v), 'The app makes your edit again now, with b.mp4.');
});

test('a new file is not heard "again", two files are named', () => {
  const v = video();
  const c = addFile({ db: v.db, contentId: v.id }, 'c.mp4');
  hear(v, { chain: true, only: [c] });
  assert.equal(says(v), 'The app listens to c.mp4 next. Your edit gets it when that is done.');
  v.db.run('UPDATE jobs SET payload_json = ?', JSON.stringify({ contentId: v.id, again: [v.b, c] }));
  assert.equal(says(v), 'The app listens to b.mp4 and c.mp4 again next. Your edit gets them when that is done.');
});

test('background work is paused: it says where to switch it on', () => {
  const v = video();
  hear(v);
  updateOps(v.db, { paused: { worker: true } });
  assert.match(says(v), /^Background work is paused\. The app listens to b\.mp4 again when you switch it back on in Settings, under Stop and pause\.$/);
});

test('his own edit is not changed by a hearing: the video can be made at once', () => {
  const v = video();
  hear(v);
  commandEditorDraft(v.db, v.id, getEditorDraft(v.db, v.id).rev, { type: 'music.set', volumeDb: -14 });
  v.db.run("UPDATE content_versions SET created_by = 'owner' WHERE id = ?", currentVersion(v.db, v.id).id);
  assert.deepEqual([makingOf(v.db, v.settings, v.id).state, inList(v)], ['notMade', null]);
  assert.equal(makingOf(v.db, v.settings, v.id).beside, 'The app listens to b.mp4 again next. Your own edit stays as it is.');
  assert.equal(listExtras(v.db, listContent(v.db), paths.data).find((i) => i.id === v.id).hearsBeside, makingOf(v.db, v.settings, v.id).beside, 'Home gets the same sentence');
  assert.equal(makeVideo(v.db, v.settings, v.id).started, true);
  assert.equal(listExtras(v.db, listContent(v.db), paths.data).find((i) => i.id === v.id).hearsBeside, null, 'not while the video is made');
});

test('beside his own edit nothing is named when nothing is heard; while the app makes the edit itself the other sentence stands', () => {
  const v = video();
  assert.equal(makingOf(v.db, v.settings, v.id).beside, null, 'no hearing');
  const job = hear(v);
  assert.equal(makingOf(v.db, v.settings, v.id).beside, undefined, 'the app is busy with it');
  v.db.run("UPDATE content_versions SET created_by = 'owner' WHERE id = ?", currentVersion(v.db, v.id).id);
  commandEditorDraft(v.db, v.id, getEditorDraft(v.db, v.id).rev, { type: 'music.set', volumeDb: -14 });
  running(v, job, { step: 'hear' });
  assert.match(makingOf(v.db, v.settings, v.id).beside, /^The app is listening to b\.mp4 again\. Your own edit stays as it is\.$/);
  updateOps(v.db, { paused: { worker: true } });
  assert.match(makingOf(v.db, v.settings, v.id).beside, /paused\. The app listens to b\.mp4 again when you switch it back on/);
});

test('nothing waits when no file is heard, when the hearing is over, or when its files have their words', () => {
  const v = video();
  assert.equal(hearings(v.db, [v.id]).size, 0);
  const job = hear(v, { only: [v.takeId] });
  assert.equal(hearings(v.db, [v.id]).size, 0, 'that take has its words');
  v.db.run("UPDATE jobs SET payload_json = ? WHERE id = ?", JSON.stringify({ contentId: v.id, again: [v.b] }), job.id);
  assert.equal(hearings(v.db, [v.id]).size, 1);
  v.db.run("UPDATE jobs SET status = 'succeeded', finished_at = ? WHERE id = ?", nowIso(), job.id);
  assert.equal(hearings(v.db, [v.id]).size, 0);
  assert.equal(hearsFor(v.db, v.settings, v.id, currentVersion(v.db, v.id), null), null);
});

test('a new file has its words, and the app still looks for missed speech or makes the edit: the video waits until the job is over', () => {
  const v = video();
  const job = hear(v, { chain: true, only: [v.takeId] }); // its words are saved already
  for (const step of ['hear', 'edit']) {
    running(v, job, { step });
    assert.deepEqual([says(v), inList(v)], ['The app makes your edit again now.', 'The app makes your edit again now.'], step);
    assert.throws(() => makeVideo(v.db, v.settings, v.id), (err) => err.status === 409, step);
  }
  v.db.run("UPDATE jobs SET status = 'failed', finished_at = ? WHERE id = ?", nowIso(), job.id);
  assert.equal(makingOf(v.db, v.settings, v.id).state, 'notMade');
});

test('the list promises nothing for a video that is being made without the file', () => {
  const v = video();
  assert.equal(makeVideo(v.db, v.settings, v.id).started, true);
  hear(v);
  assert.equal(inList(v), null);
});
