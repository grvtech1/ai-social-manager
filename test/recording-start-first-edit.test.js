// The switch for the first edit (setting aiEdit.firstEdit): 'newest' (the default) makes the lines from the newest take
// as before; 'all' reads every take, asks the free AI what each sentence means, and never makes the lines again over
// his work. Made-up words only; no real model is called.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRouter } from '../src/web/http.js';
import { offerFor, registerEditorFirst } from '../src/web/api-editor-first.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { paths } from '../src/config.js';
import { currentVersion, getItem } from '../src/content/store.js';
import { commandEditorDraft, getEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { createRecording, firstEditOffer, meaningForRecording, startRecordingEdit, EDIT_EXISTS } from '../src/content/recording-start.js';
import { afterTranscribe, afterTranscribeChain } from '../src/content/recording-route.js';
import { newId, nowIso } from '../src/core/util.js';
import { missed, take } from './first-edit-helpers.js';
import { planJoins } from '../src/content/takes-job.js';

const HELLO = 'aaj dukaan ke ek kaam ki baat';
const BILL = 'dukaan ka invoice printer se nikalta hai';
const CARE = 'रोज़ सुबह दुकान खोलकर printer साफ़ करो';
const MONEY = 'grahak ko paisa wapas turant milta';
const ASIDE = 'yeh Paytm wala camera theek hai na';
const END = 'agle hafte phir milenge dosto';

let order = 0;
/** A heard take of the video: a row only (no file is read), newer than the one before it. */
function addTake(db, contentId, sentences) {
  const id = newId('ast');
  const { words } = take(id, sentences);
  const meta = { takeLook: { seconds: 65 }, transcript: { source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words } };
  const at = new Date(Date.parse(nowIso()) + (order += 1) * 1000).toISOString();
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'own_recording', 'own', '[]', 1, ?, ?, ?)",
    id, path.join(paths.uploads, `${id}.mp4`), id, contentId, at, JSON.stringify(meta));
  return id;
}
function video(firstEdit) {
  const db = freshDb();
  const settings = settingsFor(db, firstEdit ? { aiEdit: { firstEdit } } : {});
  const { contentId } = createRecording(db, settings, { title: 'Dukaan in one minute', language: 'hinglish' });
  return { db, settings, contentId };
}
const planOf = (v) => currentVersion(v.db, v.contentId).package.takePlan;
const takesUsed = (v) => [...new Set(planOf(v).lineChoices.map((c) => c.takeId))];
const reason = (v) => getItem(v.db, v.contentId).state_reason;
/** A line he may cut: its point keeps another. */
function spare(draft) {
  const kept = draft.project.package.takePlan.lines.filter((l) => l.status === 'kept');
  return kept.find((l) => kept.some((o) => o !== l && o.sceneId === l.sceneId)).id;
}
const FIRST = [HELLO, BILL, CARE, END];
const SECOND = [BILL, MONEY, END];

test('by default the lines come from the newest take alone, as before', () => {
  const v = video();
  assert.equal(v.settings.aiEdit.firstEdit, 'newest');
  addTake(v.db, v.contentId, FIRST);
  const newest = addTake(v.db, v.contentId, SECOND);
  startRecordingEdit(v.db, v.contentId);
  assert.deepEqual(takesUsed(v), [newest]);
  assert.equal(planOf(v).lines.length, 3);
  assert.equal(planOf(v).cuts, undefined);
});

test('what nobody understood stands in the lines of the newest take too, and choosing the takes again keeps its place and the question', async () => {
  const v = video();
  const id = addTake(v.db, v.contentId, [HELLO, missed(3), BILL, CARE, missed(14), END]);
  startRecordingEdit(v.db, v.contentId);
  const gone = () => planOf(v).lines.filter((l) => l.status === 'dropped').map((l) => [l.text, l.takeId, l.end - l.start > 10]);
  const before = [planOf(v).marks, gone()];
  assert.deepEqual(gone(), [['(not understood).', id, false], ['(not understood).', id, true]]);
  assert.deepEqual(planOf(v).marks.map((m) => m.ask), ['unheard', 'unheard']);
  await planJoins({ db: v.db, secrets: { has: () => false }, settings: v.settings, contentId: v.contentId });
  assert.equal(currentVersion(v.db, v.contentId).created_by, 'takes');
  assert.deepEqual([planOf(v).marks, gone()], before);
});

test("with 'all', every take is read, repeats are cut, and an answer from the AI becomes a question", () => {
  const v = video('all');
  const a = addTake(v.db, v.contentId, [HELLO, BILL, ASIDE, CARE, END]);
  const b = addTake(v.db, v.contentId, SECOND);
  const answer = Array.from({ length: 8 }, (_, i) => (i === 2 ? { use: false, reason: 'aside', sameAs: null } : { use: true, reason: null, sameAs: null }));
  assert.equal(startRecordingEdit(v.db, v.contentId, () => {}, { answer }).editReady, true);
  assert.deepEqual(takesUsed(v), [a, b]);
  assert.equal(planOf(v).lines.length, 8);
  assert.deepEqual(planOf(v).marks.map((m) => m.ask), ['fact']); // a name said only there
  assert.ok(planOf(v).cuts.length >= 1);
  assert.equal(startRecordingEdit(v.db, v.contentId, () => {}, { answer }).unchanged, true);
});

test("with 'all', the lines are made again after a new take only when he has not touched them", () => {
  const v = video('all');
  addTake(v.db, v.contentId, FIRST);
  startRecordingEdit(v.db, v.contentId);
  const b = addTake(v.db, v.contentId, SECOND);
  const made = startRecordingEdit(v.db, v.contentId);
  assert.equal(made.editReady, true);
  assert.ok(takesUsed(v).includes(b));

  const opened = getEditorDraft(v.db, v.contentId);
  const lineId = spare(opened);
  const cut = commandEditorDraft(v.db, v.contentId, opened.rev, { type: 'line.decision', lineId, decision: 'drop' });
  addTake(v.db, v.contentId, [HELLO, CARE]);
  const held = startRecordingEdit(v.db, v.contentId);
  assert.deepEqual([held.editExists, currentVersion(v.db, v.contentId).version_no], [true, made.versionNo]);
  assert.equal(reason(v), 'New take: 2 lines have a new telling.');
  // Undone is still his work: the redo would be lost.
  undoEditorDraft(v.db, v.contentId, cut.rev);
  assert.equal(startRecordingEdit(v.db, v.contentId).editExists, true);
});

test('by default a draft step does not stop the lines being made again, as before', () => {
  const v = video();
  addTake(v.db, v.contentId, FIRST);
  startRecordingEdit(v.db, v.contentId);
  const opened = getEditorDraft(v.db, v.contentId);
  const lineId = spare(opened);
  commandEditorDraft(v.db, v.contentId, opened.rev, { type: 'line.decision', lineId, decision: 'drop' });
  addTake(v.db, v.contentId, SECOND);
  assert.equal(startRecordingEdit(v.db, v.contentId).editReady, true);
  assert.notEqual(reason(v), EDIT_EXISTS);
});

test("the AI is asked only with 'all', and a failure never stops the edit", async () => {
  const calls = [];
  const ask = async (input) => { calls.push(input); return 'answer'; };
  const off = video();
  addTake(off.db, off.contentId, FIRST);
  assert.equal(await meaningForRecording({ ...off, ask }), null);
  const on = video('all');
  assert.equal(await meaningForRecording({ ...on, ask }), null, 'no take yet');
  addTake(on.db, on.contentId, FIRST);
  addTake(on.db, on.contentId, SECOND);
  assert.equal(await meaningForRecording({ ...on, ask }), 'answer');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].lines.length, 7);
  assert.ok(Array.isArray(calls[0].groups));
  const logged = [];
  assert.equal(await meaningForRecording({ ...on, ask: async () => { throw new Error('no internet'); }, log: (m) => logged.push(m) }), null);
  assert.match(logged.join(' '), /not asked/);
});

test('the answer reaches the edit after a transcription, from either chain', () => {
  for (const after of [afterTranscribe, afterTranscribeChain]) {
    const v = video('all');
    addTake(v.db, v.contentId, [HELLO, BILL, ASIDE, CARE, END]);
    const answer = [0, 1, 2, 3, 4].map((i) => (i === 2 ? { use: false, reason: 'aside', sameAs: null } : { use: true, reason: null, sameAs: null }));
    after(v.db, v.contentId, { where: 'kaggle' }, () => {}, { meaning: answer });
    assert.equal(planOf(v).marks.length, 1, after.name);
  }
});

test('on the Edit screen a first edit is offered and made for one video, whatever the setting says', async () => {
  const v = video();
  addTake(v.db, v.contentId, FIRST);
  startRecordingEdit(v.db, v.contentId);
  assert.equal(firstEditOffer(v.db, v.contentId), null, 'one take');
  addTake(v.db, v.contentId, SECOND);
  startRecordingEdit(v.db, v.contentId);
  assert.deepEqual(firstEditOffer(v.db, v.contentId), { takes: 2 });

  const asked = [];
  const router = createRouter();
  registerEditorFirst(router, { db: v.db, getSettings: () => v.settings, secrets: { has: () => false } });
  const post = async (body) => {
    const url = `/api/content/${v.contentId}/editor/first/make`;
    const { handler, params } = router.match('POST', url);
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', url, headers: { 'content-type': 'application/json' } });
    let out;
    await handler(req, { writeHead() { return this; }, setHeader() {}, end(text) { out = JSON.parse(text); } }, params);
    return out.data;
  };
  await assert.rejects(post({ ai: 'yes' }), /free AI may read/);
  const { job } = await post({ ai: false });
  assert.equal(job.type, 'editor.first-edit');
  assert.equal((await post({ ai: false })).job.id, job.id, 'a second press makes no second job');
  const { firstEdit: { takeIds, asks, ...offer } } = await offerFor({ db: v.db, getSettings: () => v.settings, secrets: { has: () => false } }, v.contentId);
  assert.deepEqual(offer, { takes: 2, ai: 'none' });
  assert.equal(takeIds.length, 2, 'the takes that a yes here is about');
  assert.deepEqual(asks.files.map((f) => f.id), [...takeIds].sort(), 'and how they are now, to send back');
  assert.equal((await offerFor({ db: v.db, getSettings: () => v.settings, secrets: { has: () => true } }, v.contentId)).firstEdit.ai, 'google');

  const run = createHandlers({ db: v.db, getSettings: () => v.settings, secrets: { has: () => { asked.push(1); return false; } } })['editor.first-edit'];
  const done = await run({ contentId: v.contentId, ai: false }, { job: { id: job.id }, log: () => {} });
  assert.equal(done.editReady, true);
  assert.deepEqual(asked, [], 'without his word the free AI is not even looked for');
  assert.equal(planOf(v).by, 'first edit: simple rules');
  assert.equal(takesUsed(v).length, 2);
  assert.equal(firstEditOffer(v.db, v.contentId), null, 'it has one now');
});
