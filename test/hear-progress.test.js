// How far the hearing is, for the page he waits on (src/content/hear-progress.js): which file, and about how long it may still take. The
// minutes come from the length of the sound and the speed of this laptop; a way whose speed is not known says none. Nothing real is heard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_SPEED, hearProgress, hearSpeed, keepHearSpeed } from '../src/content/hear-progress.js';
import { addEvent, enqueue } from '../src/jobs/queue.js';
import { registerTakes } from '../src/web/api-takes.js';
import { createRouter } from '../src/web/http.js';
import { freshDb } from './helpers.js';
import { NO_KEYS, addFile, filmed, hearJob, offlineModel } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';

const HELLO = 'aaj dukaan ke ek kaam ki baat';
const BILL = 'dukaan ka invoice printer se nikalta hai';
const END = 'agle hafte phir milenge dosto';
const says = (...sentences) => take('x', sentences).words;

/** A job with these steps written into it: { db, id, at (the time of the last one) }. */
function running(...steps) {
  const db = freshDb();
  const { id } = enqueue(db, { type: 'takes.transcribe', payload: { contentId: 'cnt_1' } });
  for (const progress of steps) addEvent(db, id, 'info', 'a step', { progress });
  addEvent(db, id, 'info', 'a line without a step');
  return { db, id, at: Date.parse(db.get('SELECT at FROM job_events WHERE job_id = ? ORDER BY id DESC LIMIT 1', id).at) };
}
const FILE_2 = { step: 'hear', where: 'here', file: 2, files: 3, sound: 60, ahead: 65, speed: 1.7 };

test('the time left is the rest of this file and the files after it, and it counts down', () => {
  const { db, id, at } = running({ ...FILE_2, file: 1 }, FILE_2);
  const minutes = (after) => hearProgress(db, id, at + after * 1000).minutes;
  assert.deepEqual(hearProgress(db, id, at), { step: 'hear', where: 'here', file: 2, files: 3, minutes: 4, late: false });
  assert.deepEqual([30, 60, 95].map(minutes), [4, 3, 2]);
});

test('longer than this file should take: no number any more', () => {
  const { db, id, at } = running(FILE_2);
  assert.deepEqual(hearProgress(db, id, at + 103_000), { step: 'hear', where: 'here', file: 2, files: 3, minutes: null, late: true });
});

test('a way whose speed is not known says no minutes, and the next step replaces the one before', () => {
  const kaggle = running({ step: 'hear', where: 'kaggle', files: 3 });
  assert.deepEqual(hearProgress(kaggle.db, kaggle.id, kaggle.at + 9e6), { step: 'hear', where: 'kaggle', file: null, files: 3, minutes: null, late: false });
  const edit = running(FILE_2, { step: 'edit' });
  assert.equal(hearProgress(edit.db, edit.id, edit.at).step, 'edit');
  const none = running();
  assert.equal(hearProgress(none.db, none.id, none.at), null);
});

test('the speed: 1.7 until this laptop was measured, then what was measured; a short sound or a laptop that slept measures nothing', () => {
  const db = freshDb();
  assert.equal(FIRST_SPEED, 1.7);
  assert.equal(hearSpeed(db), 1.7);
  keepHearSpeed(db, { sound: 60, ms: 78_000 });
  assert.equal(hearSpeed(db), 1.3);
  for (const wrong of [{ sound: 8, ms: 40_000 }, { sound: 60, ms: 4_000_000 }, { sound: 60, ms: 0 }, { sound: 0, ms: 5000 }]) keepHearSpeed(db, wrong);
  assert.equal(hearSpeed(db), 1.3);
});

test('the job says each file before it is heard here, and that the edit is made after the last one', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    for (const name of ['a.mp4', 'b.mp4', 'c.mp4']) addFile(v, name);
    const steps = [];
    await hearJob(v, { 'a.mp4': says(HELLO, BILL), 'b.mp4': new Error('no sound'), 'c.mp4': says(END) }, { steps });
    const here = { step: 'hear', where: 'here', files: 3, sound: 65, speed: 1.7 };
    assert.deepEqual(steps, [{ ...here, file: 1, ahead: 130 }, { ...here, file: 2, ahead: 65 }, { ...here, file: 3, ahead: 0 }, { step: 'edit' }], 'there is no AI to ask, so no step says that one reads the words');
  } finally { back(); }
});

test('the small model on this laptop has no measured speed', async () => {
  const v = filmed({});
  addFile(v, 'a.mp4');
  const steps = [];
  await hearJob(v, { 'a.mp4': says(HELLO, BILL) }, { payload: {}, steps, localReady: () => false });
  assert.deepEqual(steps.map((s) => [s.step, s.speed]), [['hear', null]], 'and no edit is made from its words');
});

test('the takes answer carries it while the job runs, and only then', async () => {
  const v = filmed();
  addFile(v, 'a.mp4');
  const { id } = enqueue(v.db, { type: 'takes.transcribe', payload: { contentId: v.contentId, chain: true } });
  addEvent(v.db, id, 'info', 'a step', { progress: { ...FILE_2, sound: 600 } });
  const router = createRouter();
  registerTakes(router, { db: v.db, secrets: NO_KEYS, getSettings: () => v.settings });
  const read = async () => {
    const url = new URL(`/api/content/${v.contentId}/takes`, 'http://127.0.0.1');
    const { handler, params } = router.match('GET', url.pathname);
    let body;
    await handler({}, { writeHead() {}, end(text) { body = JSON.parse(text); } }, params, url);
    return body.data.jobs.transcribe;
  };
  assert.ok(!('progress' in await read()), 'it waits in the line');
  v.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", id);
  assert.deepEqual((await read()).progress, { step: 'hear', where: 'here', file: 2, files: 3, minutes: 19, late: false });
});
