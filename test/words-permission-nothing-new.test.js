// The sixth review of the words permission (Dec 2026), 3 and 4: a hearing of an older app that does not name its takes is not started again (3), and a
// hearing that found no new words asks no AI (4). The jobs run as the app runs them; the network only counts, the hearing is a stand-in, the words are
// made up. The tests with a number fail on the patch as it was reviewed; the others say what must keep working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST, GOOGLE, KEYS, call, freeOnly, hostsOf, page, press, pressed, reply, video } from './words-permission-helpers.js';
import { addFile, offlineModel } from './heard-here-helpers.js';
import { SAID, runNext } from './heard-run-helpers.js';
import { ASR_SOURCE } from '../src/cloud/asr-kaggle.js';
import { currentVersion } from '../src/content/store.js';
import { BY_MODEL } from '../src/content/recording-package.js';
import { queueUploadChain } from '../src/content/recording-route.js';
import { cancelJob, enqueue, fail, getJob, retryJob } from '../src/jobs/queue.js';
import { registerCore } from '../src/web/api-core.js';
import { createRouter } from '../src/web/http.js';
import { canRetry, readJobs } from '../public/v5/features/settings/ops.read.model.js';

const HEAR = 'takes.transcribe';
const FIRST_EDIT = 'editor.first-edit';
const free = (v) => { v.settings = freeOnly(v.settings); return v; };
/** The job list as the page gets it. */
async function jobList(v) {
  const router = createRouter();
  registerCore(router, { db: v.db, secrets: KEYS, getSettings: () => v.settings });
  const { handler, params } = router.match('GET', '/api/jobs');
  let list = null;
  await handler({}, { writeHead: () => {}, end: (text) => { list = JSON.parse(text).data; } }, params, new URL('http://127.0.0.1/api/jobs'));
  return list;
}

/* 3. A hearing that does not name its takes */

const unheard = (v) => v.ids.forEach((id) => v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript') WHERE id = ?", id));
/** What the app before this one queued for "Find my words" when the page named no take. */
const oldPress = (v) => enqueue(v.db, { type: HEAR, payload: { contentId: v.contentId }, idempotencyKey: `${HEAR}:${v.contentId}`, allowRepeat: true, maxAttempts: 1 });
const PRESS_AGAIN = /Your takes|Find my words/;

for (const [state, stop] of [['was cancelled', (v, id) => cancelJob(v.db, id)], ['failed', (v, id) => fail(v.db, id, new Error('made up'))], ['is paused', (v, id) => v.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", id)]]) {
  test(`3. a press of an older app that ${state} is not started again from the job list, and the list offers no such button`, async () => {
    const v = free(video());
    const { id } = oldPress(v);
    stop(v, id);
    const { status } = getJob(v.db, id);
    addFile(v, 'later.mp4', {});
    assert.throws(() => retryJob(v.db, id), PRESS_AGAIN);
    assert.equal(getJob(v.db, id).status, status);
    const data = await jobList(v);
    assert.equal(data.find((j) => j.id === id).askAgain, true);
  });
}

test('3. a press of an older app that still waits when the app is new: it stops, listens to nothing and says what to press', async (t) => {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  unheard(v);
  oldPress(v);
  addFile(v, 'later.mp4', {});
  const { error, heard, sent } = await runNext(t, v, { said: { ...SAID, 'later.mp4': FIRST.words } });
  assert.deepEqual([heard, sent, error?.status], [[], [], 409]);
  assert.match(error.message + error.hint, PRESS_AGAIN);
});

test('a run the app started by itself, with its files named, is started again from the job list, and the list offers it', async (t) => {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  unheard(v);
  const { id } = queueUploadChain(v.db, v.contentId, { takeId: v.ids[1] });
  fail(v.db, id, new Error('made up'));
  addFile(v, 'later.mp4', {});
  const data = await jobList(v);
  assert.equal(data.find((j) => j.id === id).askAgain, false);
  retryJob(v.db, id);
  const { error, heard } = await runNext(t, v);
  assert.deepEqual([error, heard], [null, ['1.mp4']]);
});

/* 4. A hearing that found no new words */

/** The AI reads what it is sent and keeps every sentence. */
const keepsAll = (_, body) => reply({ fixes: [], sentences: [...new Set(JSON.parse(body).messages.at(-1).content.match(/\bs\d+\b/g))].map((id) => ({ id, use: true })) });
/** Two takes with Kaggle's words, Google may read them; the timing is automatic, Kaggle is off and the offline model is here. */
function heardOnKaggle(t) {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  v.settings = { ...v.settings, production: { ...v.settings.production, timing: { ...v.settings.production.timing, method: 'auto' } } };
  v.ids.forEach((id) => v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.transcript.source', ?, '$.transcript.provenance', json(?)) WHERE id = ?", ASR_SOURCE, JSON.stringify({ source: ASR_SOURCE, method: 'asr', clock: 'file' }), id));
  return v;
}
const hearAgain = async (v, ids) => { const { toHear, asks } = await page(v, HEAR); return call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'google', again: ids, takeIds: toHear, asks }); };

for (const made of [false, true]) {
  test(`4. a take is heard again and keeps its better words (${made ? 'the edit is there' : 'no edit yet'}): nothing is listened to, and no AI is asked`, async (t) => {
    const v = heardOnKaggle(t);
    if (made) assert.equal((await pressed(t, v, FIRST_EDIT, { answer: keepsAll })).error, null);
    const by = currentVersion(v.db, v.contentId).package.takePlan?.by;
    assert.equal((await hearAgain(v, [v.ids[0]])).status, 202);
    const { error, result, heard, sent } = await runNext(t, v, { answer: keepsAll });
    assert.deepEqual([error, heard, result.transcribed, sent.length], [null, [], 0, 0]);
    const { takePlan } = currentVersion(v.db, v.contentId).package;
    assert.ok(takePlan?.lines.length, 'the edit is there, by rules when there was none');
    if (made) assert.deepEqual([by, takePlan.by], [BY_MODEL, BY_MODEL], 'the edit the AI made stays');
  });
}

test('4. nothing was heard in the only take that was asked for: the AI is not asked about the others again', async (t) => {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript') WHERE id = ?", v.ids[1]);
  assert.equal((await press(v, HEAR)).status, 202);
  const { heard, sent } = await runNext(t, v, { said: { '1.mp4': [] } });
  assert.deepEqual([heard, sent], [['1.mp4'], []]);
});

test('new words: the AI is asked about them, once for the spelling and once for the meaning', async (t) => {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  assert.equal((await hearAgain(v, [v.ids[0]])).status, 202);
  const { error, sent } = await runNext(t, v, { answer: keepsAll });
  assert.equal(error, null);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
});

test('only the parts without words, heard once more, gave new words: that counts too', async (t) => {
  t.after(offlineModel());
  const v = heardOnKaggle(t);
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.unheard', json('null')) WHERE id = ?", v.ids[0]);
  let looks = 0;
  const measure = async () => (looks++ ? { seconds: 0, stretches: [] } : { seconds: 6, stretches: [{ from: 40, to: 46 }] });
  const more = async ({ transcript }) => ({ words: [...transcript.words, { ...transcript.words.at(-1), text: 'ruko', start: 41, end: 41.5 }], aligned: null });
  assert.equal((await hearAgain(v, [v.ids[0]])).status, 202);
  const { error, sent } = await runNext(t, v, { answer: keepsAll, measure, hearAgain: more });
  assert.equal(error, null);
  assert.deepEqual(hostsOf(sent), [GOOGLE]);
});

test('files added one by one, and the last one says nothing: the edit of the others is still made with the AI', async (t) => {
  t.after(offlineModel());
  const v = free(video('google', 'google'));
  unheard(v);
  v.db.run('UPDATE assets SET content_id = NULL WHERE id = ?', v.ids[1]);
  queueUploadChain(v.db, v.contentId, { takeId: v.ids[0] });
  const one = await runNext(t, v, { answer: keepsAll, meanwhile: () => {
    v.db.run('UPDATE assets SET content_id = ? WHERE id = ?', v.contentId, v.ids[1]);
    queueUploadChain(v.db, v.contentId, { takeId: v.ids[1] });
  } });
  assert.deepEqual([one.error, one.result.next, currentVersion(v.db, v.contentId).package.takePlan ?? null], [null, HEAR, null], 'the first run leaves the edit to the second');
  const two = await runNext(t, v, { answer: keepsAll, said: { '1.mp4': [] } });
  assert.deepEqual([two.error, two.heard, currentVersion(v.db, v.contentId).package.takePlan?.by], [null, ['1.mp4'], BY_MODEL]);
});

test('3. the job list of Settings has no Retry for a hearing that is asked for again, and have it for one that is tried again', () => {
  const job = (id, askAgain) => ({ id, type: HEAR, status: 'failed', attempts: 1, max_attempts: 1, payload: {}, askAgain });
  const answer = [job('job_press', true), job('job_chain', false)];
  assert.deepEqual(readJobs(answer).rows.map(canRetry), [false, true]);
});
