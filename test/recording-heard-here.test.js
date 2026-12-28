// Repair 5, parts 1 and 2: his files heard on this laptop lead to his edit by themselves, a week of Kaggle that is used up falls back
// to the offline model, and one file with no words never holds up the others. Made-up files and words; nothing real is started.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { HERE, NO_KEYS, addFile, filmed, hearJob, metaOf, offlineModel, reasonOf } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { EDIT_READY, startRecordingEdit } from '../src/content/recording-start.js';
import { noteRecordingNotStarted } from '../src/content/recording-route.js';
import { filesWithoutWords, heardWords } from '../src/content/takes-heard.js';
import { takesOf } from '../src/content/takes-job.js';
import { maxRunFor } from '../src/jobs/worker.js';
import { paths } from '../src/config.js';
import { AppError } from '../src/core/errors.js';
import { ASR_SOURCE } from '../src/cloud/asr-kaggle.js';
import fs from 'node:fs';
import path from 'node:path';

const HELLO = 'aaj dukaan ke ek kaam ki baat';
const BILL = 'dukaan ka invoice printer se nikalta hai';
const CARE = 'har subah dukaan kholkar printer saaf karo';
const MONEY = 'grahak ko paisa wapas turant milta';
const END = 'agle hafte phir milenge dosto';
const says = (...sentences) => take('x', sentences).words;
const planOf = (v) => currentVersion(v.db, v.contentId).package.takePlan;
const usedIn = (v) => new Set(planOf(v).lineChoices.map((c) => c.takeId));
const without = (v) => filesWithoutWords(takesOf(v.db, v.contentId));

test('one file heard on this laptop: his edit is ready without another press, and the free AI is asked first', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    const id = addFile(v, 'one.mp4');
    const asked = [];
    const done = await hearJob(v, { 'one.mp4': says(HELLO, BILL, END) }, { secrets: { has: (n) => { asked.push(n); return false; }, get: async () => null } });
    assert.equal(done.where, 'local');
    assert.equal(done.editReady, true);
    assert.equal(reasonOf(v), EDIT_READY);
    assert.deepEqual([...usedIn(v)], [id]);
    assert.ok(asked.length, 'the question about the meaning was reached (no key, so nothing was sent)');
  } finally { back(); }
});

test('three files heard on this laptop: one edit from all three', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    const ids = ['a.mp4', 'b.mp4', 'c.mp4'].map((n) => addFile(v, n));
    const done = await hearJob(v, { 'a.mp4': says(HELLO, BILL), 'b.mp4': says(CARE), 'c.mp4': says(MONEY, END) });
    assert.equal(done.editReady, true);
    assert.deepEqual([...usedIn(v)].sort(), [...ids].sort());
    assert.equal(without(v), null);
  } finally { back(); }
});

test('a file in which nobody speaks says so, not that the hearing did not finish', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    addFile(v, 'talk.mp4');
    addFile(v, 'shop.mp4');
    const noWords = Object.assign(new Error('there is no voice in this sound'), { details: { silent: true } });
    const done = await hearJob(v, { 'talk.mp4': says(HELLO, BILL, END), 'shop.mp4': noWords });
    assert.equal(done.editReady, true);
    assert.deepEqual(without(v).without.map((f) => [f.name, f.why]), [['shop.mp4', 'No words were heard in it.']]);
  } finally { back(); }
});

test('a word the model was not sure of is marked, as Kaggle marks it; words without a certainty stay plain', () => {
  const heard = [{ text: 'dukaan', start: 0, end: 0.4, p: 0.93 }, { text: 'jyoti', start: 0.5, end: 0.9, p: 0.31 }, { text: '<b>', start: 1, end: 1.2 }, { text: '...', start: 1.3, end: 1.4, p: 0.1 }, { text: 'नमस्ते', start: 1.5, end: 2 }];
  assert.deepEqual(heardWords(heard), [{ text: 'dukaan', start: 0, end: 0.4 }, { text: 'jyoti', start: 0.5, end: 0.9, doubt: true }, { text: 'b', start: 1, end: 1.2 }, { text: 'namaste', start: 1.5, end: 2 }]);
});

test('the job may run as long as twenty minutes of sound need on this laptop, at the slowest measured', () => {
  assert.ok(maxRunFor('takes.transcribe') >= (20 * 5 + 3 + 20) * 60_000);
});

test('one of three fails: the edit is made from the other two, and the video names the third with its reason', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    const [a, b, c] = ['a.mp4', 'b.mp4', 'c.mp4'].map((n) => addFile(v, n));
    const logged = [];
    const late = new AppError('media_timeout', 'python.exe timed out after 900s', { retryable: true });
    const done = await hearJob(v, { 'a.mp4': says(HELLO, BILL), 'b.mp4': late, 'c.mp4': says(MONEY, END) }, { logged });
    assert.equal(done.editReady, true, 'the others are not held up');
    assert.deepEqual([...usedIn(v)].sort(), [a, c].sort());
    assert.deepEqual(without(v), { files: 3, without: [{ id: b, name: 'b.mp4', why: 'Finding its words took too long.' }] });
    assert.ok(!/python|900s/.test(JSON.stringify(without(v))), 'the error itself is not for him');
    assert.ok(logged.some((m) => /timed out after 900s/.test(m)), 'the log keeps it');

    // Heard later, nothing changed by him: the edit is made again with it.
    const again = await hearJob(v, { 'b.mp4': says(CARE) }, { payload: { again: [b] } });
    assert.equal(again.editReady, true);
    assert.deepEqual([...usedIn(v)].sort(), [a, b, c].sort());
    assert.equal(without(v), null);
    assert.equal(metaOf(v, b).notHeard, undefined, 'the reason is gone with the words');
  } finally { back(); }
});

test('a file heard later never replaces an edit of his: the message about a new telling, or that his edit exists', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    addFile(v, 'a.mp4');
    const b = addFile(v, 'b.mp4');
    await hearJob(v, { 'a.mp4': says(HELLO, BILL, END) });
    const mine = addVersion(v.db, v.contentId, { ...currentVersion(v.db, v.contentId).package, cover: { text: 'Mine' } }, { createdBy: 'owner', note: 'Editor draft applied', actor: 'owner' });
    const later = await hearJob(v, { 'b.mp4': says(BILL, MONEY) }, { payload: { again: [b] } });
    assert.equal(later.editExists, true);
    assert.equal(currentVersion(v.db, v.contentId).id, mine.id);
    assert.match(reasonOf(v), /take|edit/i);
  } finally { back(); }
});

test('no file has words: the video stops with the reason, and says what to press', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    addFile(v, 'a.mp4');
    addFile(v, 'b.mp4');
    const done = await hearJob(v, {});
    assert.ok(done.chainStopped);
    assert.match(reasonOf(v), /^Your recording was not transcribed \(a\.mp4: no words were heard.*\)\. Press Transcribe to try again\.$/);
    assert.equal(without(v).without.length, 2);
    assert.equal(without(v).without[0].why, 'No words were heard in it.');
    // His press afterwards hears both again and goes on to the edit.
    const again = await hearJob(v, { 'a.mp4': says(HELLO, BILL, END), 'b.mp4': says(CARE) }, { payload: {} });
    assert.equal(again.editReady, true);
  } finally { back(); }
});

test('a file he left out whole is not heard and not named', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    addFile(v, 'a.mp4');
    addFile(v, 'dark.mp4', { exclude: [{ from: 0, to: 65 }] });
    addFile(v, 'unmeasured.mp4', { takeLook: { seconds: null }, exclude: [{ from: 0, to: 86_400 }] });
    const seen = [];
    const done = await hearJob(v, { 'a.mp4': says(HELLO, BILL, END) }, { seen });
    assert.deepEqual(seen.map((s) => s.name), ['a.mp4']);
    assert.equal(done.editReady, true);
    assert.equal(without(v), null);
  } finally { back(); }
});

test('what he marks in a file while the app hears it is kept', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    const id = addFile(v, 'a.mp4');
    const marks = [{ from: 30, to: 31 }];
    const hear = async () => {
      v.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...metaOf(v, id), exclude: marks }), id);
      return { words: says(HELLO, BILL, END), engine: 'faster-whisper-cpu-int8', clock: 'file' };
    };
    await hearJob(v, {}, { hear });
    assert.deepEqual(metaOf(v, id).exclude, marks);
    assert.ok(metaOf(v, id).transcript);
  } finally { back(); }
});

// --- the weak small model, and what the app falls back to ---

test('Kaggle is off or used up and the offline model is there: it hears them, and that is good enough to cut on', async () => {
  const back = offlineModel();
  try {
    const v = filmed({});
    addFile(v, 'a.mp4');
    const seen = [];
    const done = await hearJob(v, { 'a.mp4': says(HELLO, BILL, END) }, { payload: {}, seen });
    assert.deepEqual(seen, [{ name: 'a.mp4', method: 'faster-whisper' }], 'the good one, not the small one');
    assert.equal(done.where, 'local');
    assert.equal(done.editReady, true);
    assert.equal(v.settings.production.timing.method, 'whisper', 'his setting is not changed');
  } finally { back(); }
});

test('Kaggle breaks off: the offline model on this laptop hears them; without it the video says that it did not finish', async () => {
  const broken = { payload: {}, over: () => false, kaggleClient: { whoami: async () => 'me' }, asr: async () => { throw new AppError('kaggle_failed', 'The Kaggle transcription ended: ERROR', { retryable: true }); } };
  const alone = filmed({});
  addFile(alone, 'a.mp4');
  await assert.rejects(hearJob(alone, { 'a.mp4': says(HELLO, BILL, END) }, broken), (e) => e.code === 'kaggle_failed');
  assert.match(reasonOf(alone), /did not finish/);
  const back = offlineModel();
  try {
    const v = filmed({});
    const id = addFile(v, 'a.mp4');
    const logged = [];
    const done = await hearJob(v, { 'a.mp4': says(HELLO, BILL, END) }, { ...broken, logged });
    assert.deepEqual([done.where, done.editReady, done.weekUsed], ['local', true, undefined]);
    assert.ok(logged.some((m) => /Kaggle could not hear them.*ended: ERROR/.test(m)), 'the reason is in the log');
    assert.ok(!logged.some((m) => /the cloud is off/.test(m)));
    // Heard on Kaggle before: this laptop's words would be worse, so his press for new ones still says that Kaggle broke off.
    const meta = metaOf(v, id);
    v.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, transcript: { ...meta.transcript, source: ASR_SOURCE } }), id);
    await assert.rejects(hearJob(v, { 'a.mp4': says(HELLO) }, { ...broken, payload: { again: [id] } }), (e) => e.code === 'kaggle_failed');
  } finally { back(); }
});

test('only the small model is there: no edit from its words, a true sentence, and the next press hears them again', async () => {
  const v = filmed({});
  const id = addFile(v, 'a.mp4');
  const before = currentVersion(v.db, v.contentId).id;
  const said = { 'a.mp4': says(HELLO, BILL, END) };
  const first = await hearJob(v, said, { payload: {} });
  assert.equal(first.where, 'pc');
  assert.ok(first.chainStopped);
  assert.equal(currentVersion(v.db, v.contentId).id, before);
  assert.match(reasonOf(v), /small model on this laptop.*Turn on Kaggle in Setup, then press Transcribe\.$/);
  // The words are there but weak: a second press may not slip past the stop.
  const seen = [];
  const second = await hearJob(v, said, { payload: {}, seen });
  assert.equal(seen.length, 1, 'heard again, for the first words are not good enough');
  assert.ok(second.chainStopped);
  assert.equal(currentVersion(v.db, v.contentId).id, before);
  assert.deepEqual(without(v).without.map((x) => x.id), [id]);
  // Once the offline model is there, the same press makes the edit.
  const back = offlineModel();
  try {
    assert.equal((await hearJob(v, said, { payload: {} })).editReady, true);
  } finally { back(); }
});

test('the week of Kaggle is used up and no offline model is there: the sentence says that, not "turn on Kaggle"', async () => {
  const usedUp = { payload: {}, kaggleClient: {}, over: () => true };
  const v = filmed({});
  addFile(v, 'a.mp4');
  const done = await hearJob(v, { 'a.mp4': says(HELLO, BILL, END) }, usedUp);
  assert.equal(done.where, 'pc');
  assert.equal(done.weekUsed, true);
  assert.match(reasonOf(v), /^Kaggle's free hours for this week are used up/);
  assert.ok(!/Turn on Kaggle/.test(reasonOf(v)));
  const back = offlineModel();
  try {
    const v2 = filmed({});
    addFile(v2, 'a.mp4');
    const good = await hearJob(v2, { 'a.mp4': says(HELLO, BILL, END) }, usedUp);
    assert.equal(good.where, 'local');
    assert.equal(good.editReady, true);
  } finally { back(); }
});

test('hearing on this laptop is chosen but its files are missing: every sentence names that', async () => {
  const v = filmed();
  const id = addFile(v, 'a.mp4');
  const missing = /^Hearing on this laptop is chosen in Setup.*its files are missing\. Ask Claude to set it up again/;
  assert.match(noteRecordingNotStarted(v.db, v.settings, NO_KEYS, { kind: 'take_video', contentId: v.contentId, viaPhone: false }), missing);
  // His own press, and a chain that was waiting when the files went away.
  for (const payload of [{}, { chain: true, only: [id] }]) {
    v.db.run('UPDATE content_items SET state_reason = NULL WHERE id = ?', v.contentId);
    await hearJob(v, {}, { payload, hear: undefined }).catch(() => null);
    assert.match(reasonOf(v), missing, JSON.stringify(payload));
  }
});

// --- his own press ---

test('his own press on a recording with no edit goes on to the edit, also when every file has its words', async () => {
  const back = offlineModel();
  try {
    const v = filmed({ ...HERE, aiEdit: { fromRecorder: false } });
    addFile(v, 'a.mp4');
    const said = { 'a.mp4': says(HELLO, BILL, END) };
    const done = await hearJob(v, said, { payload: {} });
    assert.equal(done.editReady, true, 'even with "by itself" switched off: he pressed');
    const heard = filmed();
    addFile(heard, 'a.mp4', { transcript: { source: 'faster-whisper-cpu-int8', method: 'asr', clock: 'file', words: FIXTURE_WORDS } });
    assert.equal((await hearJob(heard, {}, { payload: {} })).editReady, true);
  } finally { back(); }
});

test('his own press that fails says so on the video', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    v.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at) VALUES ('ast_gone', 'take_video', ?, 'gone.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, '2026-12-28T00:00:00.000Z')", path.join(paths.uploads, 'gone-for-good.mp4'), v.contentId);
    await assert.rejects(hearJob(v, {}, { payload: {} }));
    assert.equal(reasonOf(v), 'Transcription did not finish. Press Transcribe to try again.');
  } finally { back(); }
});

test('a file that is gone or cannot be read does not hold up the others', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    fs.mkdirSync(paths.uploads, { recursive: true });
    const gone = addFile(v, 'gone.mp4', { takeLook: undefined });
    addFile(v, 'a.mp4');
    const done = await hearJob(v, { 'a.mp4': says(HELLO, BILL, END) });
    assert.equal(done.editReady, true);
    assert.deepEqual(without(v), { files: 2, without: [{ id: gone, name: 'gone.mp4', why: 'The app could not read it.' }] });
  } finally { back(); }
});

test('a video with a script heard on this laptop is as before: his press only writes the words down, the chain plans', async () => {
  const back = offlineModel();
  try {
    const v = filmed();
    const idea = getIdea('counter-arguments');
    const item = createContentItem(v.db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(v.db, item.id, packageFromIdea(idea, v.settings), { createdBy: 'template' });
    const s = { ...v, contentId: item.id };
    addFile(s, 'a.mp4');
    const said = { 'a.mp4': says(HELLO, BILL, END) };
    const done = await hearJob(s, said, { payload: {} });
    assert.deepEqual(Object.keys(done).sort(), ['cleanup', 'notKept', 'transcribed', 'unheard', 'where']);
    assert.equal(v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'takes.plan'").n, 0);
    addFile(s, 'b.mp4');
    assert.equal((await hearJob(s, { 'b.mp4': says(CARE) })).next, 'takes.plan');
  } finally { back(); }
});

test('startRecordingEdit never reads the words of the small model', () => {
  const v = filmed({}, null);
  addFile(v, 'a.mp4', { transcript: { source: 'this PC (Whisper)', method: 'asr', clock: 'file', words: FIXTURE_WORDS } });
  assert.throws(() => startRecordingEdit(v.db, v.contentId), /no words yet/);
});
