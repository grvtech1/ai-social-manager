// The sixth review of the words permission (Dec 2026), the jobs: files that come one after another, a Studio recording beside them, a press in between, a
// run that is tried again. Every take has his yes, so whatever the order the edit is made with the AI from all of them, and no later run puts one made by
// simple rules in its place. The jobs run as the app runs them; the network only counts, the hearing is a stand-in, the words are made up. Each of these
// failed on the patch as it was reviewed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIRST, GOOGLE, SECOND, freeOnly, hostsOf, page, call, pressed, reply, video, words } from './words-permission-helpers.js';
import { addFile, metaOf, offlineModel, reasonOf } from './heard-here-helpers.js';
import { runNext } from './heard-run-helpers.js';
import { currentVersion } from '../src/content/store.js';
import { BY_MODEL } from '../src/content/recording-package.js';
import { EDIT_READY } from '../src/content/recording-start.js';
import { queueUploadChain } from '../src/content/recording-route.js';
import { enqueue, fail, retryJob } from '../src/jobs/queue.js';

const HEAR = 'takes.transcribe';
const CUTTING = 'AI Edit is cutting your recording (transcribing on Kaggle, then choosing and joining the lines)';
const SAID = { '0.mp4': FIRST.words, '1.mp4': SECOND.words, 'third.mp4': words('naya maal kal subah aayega', 'dukaan kal jaldi khulegi').words };
/** The AI reads what it is sent and keeps every sentence. */
const keepsAll = (_, body) => reply({ fixes: [], sentences: [...new Set(JSON.parse(body).messages.at(-1).content.match(/\bs\d+\b/g))].map((id) => ({ id, use: true })) });

/** Two files with his yes and with words. */
function twoHeard(t) {
  t.after(offlineModel());
  const v = video('google', 'google');
  v.settings = freeOnly(v.settings);
  return v;
}
/** And with an edit the AI made of them. */
async function withAiEdit(t) {
  const v = twoHeard(t);
  assert.equal((await pressed(t, v, 'editor.first-edit', { answer: keepsAll })).error, null);
  assert.equal(planOf(v).by, BY_MODEL);
  return v;
}
const planOf = (v) => currentVersion(v.db, v.contentId).package.takePlan ?? {};
const inEdit = (v) => [...new Set((planOf(v).lines ?? []).map((l) => l.takeId))];
const add = (v, name) => { const id = addFile(v, name, { toldReader: 'google' }); queueUploadChain(v.db, v.contentId, { takeId: id }); return id; };
/** The step after a Studio recording became a take (takes.from_recording in handlers.js), with the answer he gave about it since; `more` = {}: as the step leaves it, with none. */
const recorded = (v, name, more = { toldReader: 'google' }) => { const id = addFile(v, name, more); enqueue(v.db, { type: HEAR, payload: { contentId: v.contentId, auto: true, only: [id] }, idempotencyKey: `${HEAR}:auto:${id}`, maxAttempts: 1 }); return id; };
const run = (t, v, more = {}) => runNext(t, v, { said: SAID, answer: keepsAll, ...more });
/** The edit is the AI's, and these takes are in it. */
const isWhole = (v, ...ids) => assert.deepEqual([planOf(v).by, ids.filter((id) => !inEdit(v).includes(id))], [BY_MODEL, []]);

test('a file added while a Studio recording is on its way: both are in an edit by the AI, whichever is heard first', async (t) => {
  for (const order of ['recording', 'file']) {
    const v = await withAiEdit(t);
    let ids;
    if (order === 'recording') { const b = add(v, '1.mp4'); ids = [b, recorded(v, 'third.mp4')]; } else { const c = recorded(v, 'third.mp4'); ids = [c, add(v, '1.mp4')]; v.db.run("UPDATE jobs SET run_after = '2099-01-01T00:00:00.000Z' WHERE json_extract(payload_json, '$.auto') = 1"); }
    const one = await run(t, v);
    v.db.run("UPDATE jobs SET run_after = '2020-01-01T00:00:00.000Z' WHERE status = 'queued' AND type = ?", HEAR);
    const two = await run(t, v);
    assert.deepEqual([one.error, two.error, one.heard.length + two.heard.length], [null, null, 2], order);
    isWhole(v, ...ids);
  }
});

test('a good file, and one with no sound added while it is heard: the good one is in the edit', async (t) => {
  for (const edited of [true, false]) {
    const v = edited ? await withAiEdit(t) : twoHeard(t);
    const good = add(v, 'third.mp4');
    let silent = null;
    const one = await run(t, v, { meanwhile: () => { silent ??= add(v, 'silent.mp4'); } });
    assert.equal(one.result.next, HEAR, 'the edit is left to the run of the other file');
    v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.exclude', json(?)) WHERE id = ?", JSON.stringify([{ from: 0, to: 65 }]), silent); // and he leaves it out: nothing is left to hear
    const two = await run(t, v);
    assert.deepEqual([two.error, two.heard], [null, []]);
    isWhole(v, good);
  }
});

test('"Make my edit" while an added file waits: the file comes into an edit by the AI', async (t) => {
  const v = twoHeard(t);
  const id = add(v, 'third.mp4');
  assert.equal((await pressed(t, v, 'editor.first-edit', { answer: keepsAll })).error, null);
  isWhole(v);
  await run(t, v);
  isWhole(v, id);
});

test('a file joins the run that waits while his press is listened to: that run asks about all of them', async (t) => {
  const v = twoHeard(t);
  const a = add(v, '1.mp4');
  const { toHear, asks } = await page(v, HEAR);
  assert.equal((await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'google', takeIds: toHear, asks })).status, 202);
  v.db.run("UPDATE jobs SET run_after = '2020-01-01T00:00:00.000Z' WHERE json_extract(payload_json, '$.press') IS NOT NULL");
  let b = null;
  const one = await run(t, v, { meanwhile: () => { b ??= add(v, 'third.mp4'); } });
  assert.deepEqual([one.heard, one.result.next], [['1.mp4'], HEAR]);
  const two = await run(t, v);
  assert.deepEqual([two.heard, hostsOf(two.sent)], [['third.mp4'], [GOOGLE]]);
  isWhole(v, a, b);
});

test('a spelling put right in an older take by the run before: the next run still asks', async (t) => {
  const v = twoHeard(t);
  v.db.run("UPDATE assets SET meta_json = json_set(meta_json, '$.transcript.words[9].text', 'invoise') WHERE id = ?", v.ids[0]);
  const a = add(v, '1.mp4');
  let b = null;
  const rights = (n, body) => (n === 1 ? reply({ fixes: [{ sentence: 's2', heard: 'invoise', right: 'invoice' }] }) : keepsAll(n, body));
  await run(t, v, { answer: rights, meanwhile: () => { b ??= add(v, 'third.mp4'); } });
  assert.equal(metaOf(v, v.ids[0]).transcript.words[9].text, 'invoice', 'the older take was put right');
  await run(t, v);
  isWhole(v, a, b);
});

test('a run that failed and is tried again after a later one made the edit: its file comes in, with the AI', async (t) => {
  const v = twoHeard(t);
  const a = add(v, '1.mp4');
  const { id } = v.db.get("SELECT id FROM jobs WHERE type = ? AND status = 'queued'", HEAR);
  fail(v.db, id, new Error('made up'));
  const b = add(v, 'third.mp4');
  await run(t, v);
  isWhole(v, b);
  retryJob(v.db, id);
  const { heard } = await run(t, v);
  assert.deepEqual(heard, ['1.mp4']);
  isWhole(v, a, b);
});

test('a Studio recording with no words in it: the AI\'s edit stays, and the video no longer says that it is being cut', async (t) => {
  const v = await withAiEdit(t);
  const { id: made } = currentVersion(v.db, v.contentId);
  recorded(v, 'silent.mp4');
  v.db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', CUTTING, v.contentId);
  const { sent, error } = await run(t, v);
  assert.deepEqual([error, sent, currentVersion(v.db, v.contentId).id, reasonOf(v)], [null, [], made, EDIT_READY]);
});

test('two files with no sound, one after the other: nobody asks an AI about the takes that were there', async (t) => {
  const v = twoHeard(t);
  add(v, 'silent.mp4');
  let more = null;
  const one = await run(t, v, { meanwhile: () => { more ??= add(v, 'silent too.mp4'); } });
  const two = await run(t, v);
  assert.deepEqual([one.result.next, one.sent, two.sent], [HEAR, [], []]);
});

test('a Studio recording as the app files it, with no answer of his about its words: no AI is asked, also not about a file with his yes beside it', async (t) => {
  const v = twoHeard(t);
  const c = recorded(v, 'third.mp4', {});
  const b = add(v, '1.mp4');
  const one = await run(t, v);
  const two = await run(t, v);
  assert.deepEqual([one.error, two.error, one.sent, two.sent], [null, null, [], []]);
  assert.deepEqual([planOf(v).by === BY_MODEL, [b, c].filter((id) => !inEdit(v).includes(id))], [false, []], 'simple rules, with both files');
});

test('he presses while the app listens to a file it started by itself: nothing starts, he is told to wait, and the AI\'s edit with the file stays', async (t) => {
  for (const startNow of [false, true]) {
    const v = await withAiEdit(t);
    const id = add(v, 'third.mp4');
    let answer = null;
    const press = async () => { const { toHear, asks } = await page(v, HEAR); return call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'google', again: [v.ids[0]], takeIds: toHear, asks }); };
    if (startNow) { v.db.run("UPDATE jobs SET run_after = '2020-01-01T00:00:00.000Z' WHERE status = 'queued' AND type = ?", HEAR); answer = await press(); }
    await run(t, v, { meanwhile: async () => { answer ??= await press(); } });
    assert.deepEqual([answer.status, /already listening/.test(answer.error?.message)], [409, true]);
    assert.equal(v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = ? AND status = 'queued'", HEAR).n, 0);
    isWhole(v, id);
  }
});

test('a "no" that he presses while the app listens counts at once', async (t) => {
  const v = await withAiEdit(t);
  add(v, 'third.mp4');
  const { sent } = await run(t, v, { meanwhile: async () => {
    const { toHear, asks } = await page(v, HEAR);
    assert.equal((await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'none', again: [v.ids[0]], takeIds: toHear, asks })).status, 409);
  } });
  assert.deepEqual([sent, metaOf(v, v.ids[0]).toldReader === 'google'], [[], false]);
});
