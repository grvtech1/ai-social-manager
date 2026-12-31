// A recording before its first edit. "Choose the takes" looked for the placeholder's own lines ("Your recording starts the video.") in what
// he said, found none, and the video could never get its first edit again. Now it is refused there, and a video already filled that way has
// the way out: "Make my first edit". Made-up words only; no model is started and no AI is asked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { registerEditorFirst } from '../src/web/api-editor-first.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { takesWithWords } from '../src/content/his-words.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { planJoins } from '../src/content/takes-job.js';
import { firstEditOffer, startRecordingEdit } from '../src/content/recording-start.js';
import { waitsForFirstEdit } from '../src/content/recording-package.js';
import { HERE, NO_KEYS, addFile, filmed, hearJob, offlineModel, reasonOf } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';

const SAID = ['aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai', 'agle hafte phir milenge dosto'];
const MORE = ['grahak ko paisa wapas turant milta', 'agle hafte phir milenge dosto'];
const words = (...sentences) => ({ source: 'faster-whisper-cpu-int8', method: 'asr', clock: 'file', words: take('t', sentences).words });
const heard = (v, name, ...sentences) => addFile(v, name, { transcript: words(...sentences) });
const packageOf = (v) => currentVersion(v.db, v.contentId).package;
const narrations = (v) => packageOf(v).scenes.map((s) => s.narration).join(' ');
const jobs = (v, type) => v.db.all('SELECT * FROM jobs WHERE type = ?', type);
const quiet = { log: () => {}, heartbeat: () => {}, job: { id: 'job_t' } };

/** What "Choose the takes" did to a recording before its first edit. */
const choose = (v) => planJoins({ db: v.db, secrets: NO_KEYS, settings: v.settings, contentId: v.contentId });
async function trapped(settings = HERE, files = 1) {
  const v = filmed(settings);
  heard(v, 'a.mp4', ...SAID);
  if (files > 1) heard(v, 'b.mp4', ...MORE);
  await choose(v);
  return v;
}

async function call(v, method, path, body = null) {
  const router = createRouter();
  const ctx = { db: v.db, secrets: NO_KEYS, getSettings: () => v.settings };
  registerTakes(router, ctx);
  registerEditorFirst(router, ctx);
  const url = new URL(`/api/content/${v.contentId}${path}`, 'http://127.0.0.1');
  const { handler, params } = router.match(method, url.pathname);
  let out;
  await handler(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { writeHead() {}, end(text) { out = JSON.parse(text); } }, params, url);
  return out.data;
}
const firstEditOf = async (v) => (await call(v, 'GET', '/takes')).firstEdit;
/** A press as the page makes it: with what it showed of the takes. */
const pressed = async (v, path, body = {}) => call(v, 'POST', path, { ...body, asks: (await call(v, 'GET', '/takes')).asks });
const COMES_FIRST = (err) => err.status === 409 && err.message.startsWith('Your first edit comes first.') && /Edit/.test(`${err.message} ${err.hint ?? ''}`);

test('"Choose the takes" and "Put them into the video" are refused until the first edit is there', async () => {
  const v = filmed();
  heard(v, 'a.mp4', ...SAID);
  await assert.rejects(call(v, 'POST', '/takes/plan'), COMES_FIRST);
  await assert.rejects(call(v, 'POST', '/takes/join'), COMES_FIRST);
  assert.equal(jobs(v, 'takes.plan').length + jobs(v, 'takes.join').length, 0);
  startRecordingEdit(v.db, v.contentId);
  assert.equal((await pressed(v, '/takes/plan')).type, 'takes.plan', 'after it, he may');
});

test('a video with a script: the takes are chosen as before', async () => {
  const v = filmed();
  const pkg = packageOf(v);
  addVersion(v.db, v.contentId, { ...pkg, generation: { ...pkg.generation, provider: 'template' } }, { createdBy: 'owner', note: 'a script', actor: 'owner' });
  heard(v, 'a.mp4', ...SAID);
  assert.equal((await pressed(v, '/takes/plan')).type, 'takes.plan');
  assert.equal(await firstEditOf(v), undefined);
});

for (const [name, engine] of [['line by line', 'lines'], ['point by point (the older way)', 'points']]) {
  test(`a video already filled with the placeholder's lines, ${name}: the offer is there, and it works`, async () => {
    const v = await trapped({ ...HERE, aiEdit: { engine } });
    assert.ok(packageOf(v).takePlan, 'the plan holds the placeholder lines');
    assert.match(narrations(v), /Your recording starts the video/);
    assert.deepEqual(firstEditOffer(v.db, v.contentId), { takes: 1, first: true }, 'with one file too');
    await assert.rejects(call(v, 'POST', '/takes/plan'), COMES_FIRST);
    await assert.rejects(call(v, 'POST', '/takes/join'), COMES_FIRST);

    const { job } = await pressed(v, '/editor/first/make', { ai: true });
    assert.deepEqual((await firstEditOf(v)).making, { status: 'queued', error: null });
    await createHandlers({ db: v.db, secrets: NO_KEYS, getSettings: () => v.settings })['editor.first-edit'](JSON.parse(jobs(v, 'editor.first-edit')[0].payload_json), { ...quiet, job });
    assert.match(narrations(v), /invoice printer/);
    assert.doesNotMatch(narrations(v), /Your recording starts/);
    assert.equal(packageOf(v).takePlan.lines.filter((l) => l.status === 'kept').length, 3);
    assert.match(reasonOf(v), /^Your edit is ready/);
    assert.equal(await firstEditOf(v), null);
    assert.equal(firstEditOffer(v.db, v.contentId), null);
  });
}

test('the next hearing gets it out too, without a press', async (t) => {
  t.after(offlineModel());
  const v = await trapped();
  addFile(v, 'b.mp4');
  const done = await hearJob(v, { 'b.mp4': take('t', MORE).words });
  assert.equal(done.editReady, true);
  assert.match(narrations(v), /invoice printer.*paisa wapas/);
});

test('words found before, and no edit made of them: the same offer', async () => {
  const v = filmed();
  assert.deepEqual(await firstEditOf(v), { ready: false, takeIds: [], making: null }, 'no file, no words');
  assert.equal(firstEditOffer(v.db, v.contentId), null);
  heard(v, 'a.mp4', ...SAID);
  heard(v, 'b.mp4', ...MORE);
  assert.deepEqual(firstEditOffer(v.db, v.contentId), { takes: 2, first: true });
  assert.deepEqual(await firstEditOf(v), { ready: true, takeIds: takesWithWords(v.db, v.contentId), making: null });
  assert.equal(takesWithWords(v.db, v.contentId).length, 2);
});

test('the page hears that it was not made, and why; who reads the words is the one who would', async () => {
  const v = filmed({ ...HERE, aiEdit: { ai: 'local', firstEdit: 'newest' } }, null);
  heard(v, 'a.mp4', ...SAID);
  const { job } = await pressed(v, '/editor/first/make', { ai: true });
  v.db.run("UPDATE jobs SET status = 'failed', last_error = 'made up' WHERE id = ?", job.id);
  const got = await call(v, 'GET', '/takes');
  assert.deepEqual([got.firstEdit, got.reader], [{ ready: true, takeIds: takesWithWords(v.db, v.contentId), making: { status: 'failed', error: 'made up' } }, 'here']);
});

test('work of his is never replaced', async () => {
  // A step of his in Edit.
  const cut = await trapped();
  const draft = getEditorDraft(cut.db, cut.contentId);
  commandEditorDraft(cut.db, cut.contentId, draft.rev, { type: 'line.decision', lineId: packageOf(cut).takePlan.lines[0].id, decision: 'drop' });
  assert.equal(firstEditOffer(cut.db, cut.contentId), null);
  assert.equal(startRecordingEdit(cut.db, cut.contentId).editExists, true);
  // Words of his own in one of the lines.
  const own = await trapped();
  const pkg = packageOf(own);
  addVersion(own.db, own.contentId, { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 1 ? { ...s, narration: 'Dukaan ka printer roz saaf karo.' } : s)) }, { createdBy: 'owner', note: 'his own line', actor: 'owner' });
  assert.equal(waitsForFirstEdit(packageOf(own)), false);
  assert.equal(firstEditOffer(own.db, own.contentId), null);
  assert.equal(startRecordingEdit(own.db, own.contentId).editExists, true);
});

test('a hearing that fails says so on a video filled with the placeholder lines too', async (t) => {
  t.after(offlineModel());
  const v = await trapped();
  addFile(v, 'b.mp4');
  v.db.run("UPDATE assets SET meta_json = json_remove(meta_json, '$.transcript')");
  await hearJob(v, { 'a.mp4': new Error('made up'), 'b.mp4': new Error('made up') }).catch(() => {});
  assert.match(reasonOf(v) ?? '', /not transcribed|did not finish/);
});

test('the plan over the placeholder lines is not shown to him as his choice of takes', async () => {
  const v = await trapped();
  assert.equal((await call(v, 'GET', '/takes')).plan, null);
  startRecordingEdit(v.db, v.contentId);
  assert.equal((await call(v, 'GET', '/takes')).plan.lines.length, 3);
});
