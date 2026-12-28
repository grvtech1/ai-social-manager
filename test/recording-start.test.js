// P1C, PR C1: a recording-first video from start to "Your edit is ready" (src/content/recording-start.js and its place in
// src/content/recording-route.js). He makes the video before any script; his one recording is transcribed with no
// script as Whisper's prompt; then his own sentences become the lines and the chain stops there: nothing is planned,
// joined or rendered before he edits. A transcript made on this PC (weak on Hinglish) stops it as today and says why,
// never "rendered as recorded". A script video goes on exactly as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem, currentVersion, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRecording, isRecordingItem, startRecordingEdit, RECORDING_NOTE, EDIT_READY, EDIT_EXISTS } from '../src/content/recording-start.js';
import { isRecordingOrigin } from '../src/content/recording-package.js';
import { afterTranscribe, afterTranscribeChain, queueUploadChain, renderAsRecorded, noteRecordingNotStarted, noteTranscribeFailed, NEEDS_KAGGLE, TRANSCRIBE_FAILED, UPLOAD_SETTLE_MS } from '../src/content/recording-route.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { hearOnPc, transcribeTakes } from '../src/content/takes-job.js';
import { scriptLines } from '../src/edit/lines.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const NONE = { has: () => false, get: async () => null };
const jobsOf = (db, type) => db.all('SELECT * FROM jobs WHERE type = ?', type);
const noChainJobs = (db) => ['takes.plan', 'takes.join', 'content.render', 'content.preview'].forEach((type) => assert.equal(jobsOf(db, type).length, 0, `no ${type} queued`));
const transcriptOf = (words) => ({ source: 'Whisper large-v3 on Kaggle', method: 'asr', clock: 'file', words: words.map((w) => ({ ...w })) });

/** A take of the video: a row only (no file is read), with its transcript and its length measured. */
function addTake(db, contentId, { words = null, file = path.join(paths.uploads, `${newId('ast')}.mp4`) } = {}) {
  const id = newId('ast');
  const meta = { takeLook: { seconds: 65 }, ...(words ? { transcript: transcriptOf(words) } : {}) };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, contentId, nowIso(), JSON.stringify(meta));
  return id;
}
function recordingVideo(db, settings, opts = {}) {
  const made = createRecording(db, settings, { title: 'Gemini in one minute', language: 'hinglish' });
  const takeId = addTake(db, made.contentId, opts);
  return { ...made, takeId };
}
function scriptVideo(db, settings) {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  return item.id;
}

test('createRecording: a new video with a placeholder version made from his recording, ready for its upload', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, versionId } = createRecording(db, settings, { title: 'Gemini in one minute', language: 'hinglish' });
  const item = getItem(db, contentId);
  assert.equal(item.current_version_id, versionId);
  assert.equal(item.title, 'Gemini in one minute');
  assert.equal(item.language, 'hinglish');
  assert.equal(item.state, 'scripted');
  const pkg = currentVersion(db, contentId).package;
  assert.ok(isRecordingOrigin(pkg));
  assert.equal(pkg.language, 'hinglish');
  assert.equal(isRecordingItem(db, contentId), true);
  const untitled = createRecording(db, settings, { language: 'en' });
  assert.match(getItem(db, untitled.contentId).title, /^My recording/);
  assert.equal(currentVersion(db, untitled.contentId).package.language, 'en');
  noChainJobs(db);
});

test('a recording item waits the usual settle time before Kaggle (time to mark a part never to use, or press Not now)', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = createRecording(db, settings, {});
  const scripted = scriptVideo(db, settings);
  assert.equal(isRecordingItem(db, scripted), false);
  assert.equal(isRecordingItem(db, 'cnt_missing'), false);
  const now = Date.parse('2026-12-10T10:00:00.000Z');
  const job = queueUploadChain(db, contentId, { takeId: 'ast_a', now });
  assert.equal(job.run_after, new Date(now + UPLOAD_SETTLE_MS).toISOString());
  // A second file seconds later joins the same run (one Kaggle run, not two).
  const again = queueUploadChain(db, contentId, { takeId: 'ast_b', now: now + 5000 });
  assert.equal(again.id, job.id);
  assert.equal(jobsOf(db, 'takes.transcribe').length, 1);
});

test('the chain on a recording item stops after the transcription with "Your edit is ready": his lines, no plan, join or render', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, versionId, takeId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  const done = afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  assert.equal(done.editReady, true);
  const item = getItem(db, contentId);
  assert.equal(item.state_reason, EDIT_READY);
  assert.equal(EDIT_READY, 'Your edit is ready');
  const version = currentVersion(db, contentId);
  assert.notEqual(version.id, versionId, 'a new version');
  assert.equal(done.versionId, version.id);
  assert.equal(version.change_note, RECORDING_NOTE);
  assert.equal(RECORDING_NOTE, 'Lines from your recording');
  const pkg = version.package;
  assert.ok(isRecordingOrigin(pkg));
  assert.equal(scriptLines(pkg).length, pkg.takePlan.lines.length);
  assert.ok(pkg.takePlan.lines.every((l) => l.status === 'kept' && l.takeId === takeId));
  noChainJobs(db);
});

test('the Studio recorder path (auto) on a recording item also stops at "Your edit is ready", never a render', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  const done = afterTranscribe(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  assert.equal(done.editReady, true);
  assert.equal(getItem(db, contentId).state_reason, EDIT_READY);
  noChainJobs(db);
});

test('a transcript of the small model on this PC stops a recording item and says why: no new version, no render', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, versionId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  assert.deepEqual(afterTranscribeChain(db, contentId, { transcribed: 1, where: 'pc', notKept: [] }), { chainStopped: 'kaggle_failed' });
  assert.equal(getItem(db, contentId).state_reason, NEEDS_KAGGLE);
  assert.match(NEEDS_KAGGLE, /Kaggle/);
  assert.ok(!/Studio|→/.test(NEEDS_KAGGLE), 'no old v1 path');
  db.run('UPDATE content_items SET state_reason = NULL WHERE id = ?', contentId);
  const auto = afterTranscribe(db, contentId, { transcribed: 1, where: 'pc', notKept: [] });
  assert.equal(auto.chainStopped, 'kaggle_failed');
  assert.ok(!auto.renderedAsRecorded);
  assert.equal(currentVersion(db, contentId).id, versionId, 'no new version');
  noChainJobs(db);
});

test('heard by the offline model on this laptop: his edit is made as from Kaggle (28 Dec 2026: its words are good enough to cut on)', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  for (const next of [afterTranscribeChain, afterTranscribe]) {
    const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
    assert.equal(next(db, contentId, { transcribed: 1, where: 'local', notKept: [] }).editReady, true);
    assert.equal(getItem(db, contentId).state_reason, EDIT_READY);
  }
  noChainJobs(db);
});

test('when no take has words a recording item stops with the real reason in plain words', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings);
  afterTranscribeChain(db, contentId, { transcribed: 0, where: 'kaggle', notKept: ['recording.mp4: no words were heard inside the take'] });
  const reason = getItem(db, contentId).state_reason;
  assert.match(reason, /no words were heard inside the take/);
  assert.match(reason, /Press Transcribe to try again/);
  assert.ok(!/Studio|→/.test(reason));
});

test('a run with nothing new to transcribe (all takes heard before) still makes his lines', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  const done = afterTranscribeChain(db, contentId, { transcribed: 0, where: null, notKept: [] });
  assert.equal(done.editReady, true);
  assert.equal(getItem(db, contentId).state_reason, EDIT_READY);
});

test('his lines are not rebuilt over his edit: an owner version stays current and the video says his edit exists', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  const first = afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  // The same take and words again (a re-run): nothing new.
  const same = afterTranscribeChain(db, contentId, { transcribed: 0, where: null, notKept: [] });
  assert.equal(same.versionId, first.versionId);
  assert.equal(same.unchanged, true);
  assert.equal(currentVersion(db, contentId).id, first.versionId, 'no new version for the same words');
  // He applies his edit: a version of his own.
  const mine = addVersion(db, contentId, { ...currentVersion(db, contentId).package, cover: { text: 'Mine' } }, { createdBy: 'owner', note: 'Editor draft applied', actor: 'owner' });
  addTake(db, contentId, { words: FIXTURE_WORDS.slice(0, 60) });
  const later = afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  assert.equal(later.editExists, true);
  assert.equal(currentVersion(db, contentId).id, mine.id, 'his version stays current');
  assert.equal(getItem(db, contentId).state_reason, EDIT_EXISTS);
  assert.equal(EDIT_EXISTS, 'Your edit already exists, so your lines were not made again.');
});

test('a new take on the lines version (no edit of his yet) rebuilds his lines from it', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS.slice(0, 60) });
  const first = afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  const newer = addTake(db, contentId, { words: FIXTURE_WORDS });
  db.run("UPDATE assets SET created_at = '2999-01-01T00:00:00.000Z' WHERE id = ?", newer);
  const next = afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  assert.notEqual(next.versionId, first.versionId);
  assert.ok(currentVersion(db, contentId).package.takePlan.lines.every((l) => l.takeId === newer));
});

test('a failed re-run never hides "Your edit is ready" when his lines exist', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] });
  assert.deepEqual(afterTranscribeChain(db, contentId, { transcribed: 1, where: 'pc', notKept: [] }), { chainStopped: 'kaggle_failed' });
  assert.equal(getItem(db, contentId).state_reason, EDIT_READY);
  noteTranscribeFailed(db, contentId);
  assert.equal(getItem(db, contentId).state_reason, EDIT_READY);
});

test('an unexpected error while making his lines shows a plain sentence; only the log has the details', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  db.run('DROP TABLE state_transitions'); // the version cannot be saved: a database error, not a message for him
  const logged = [];
  assert.throws(() => afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] }, (m) => logged.push(m)));
  assert.equal(getItem(db, contentId).state_reason, 'Your edit could not be made. See the job history.');
  assert.ok(logged.some((m) => /state_transitions/.test(m)), 'the full error is in the log');
});

test('when the chain does not start for a recording item, the video says what to do', () => {
  const db = freshDb();
  const on = settingsFor(db, { cloud: { enabled: true } });
  const { contentId } = createRecording(db, on, {});
  const take = { kind: 'take_video', contentId, viaPhone: false };
  const reasonFor = (settings, secrets, t = take) => {
    db.run('UPDATE content_items SET state_reason = NULL WHERE id = ?', contentId);
    return noteRecordingNotStarted(db, settings, secrets, t);
  };
  assert.equal(reasonFor(on, KAGGLE), null, 'the chain starts: nothing to say');
  assert.equal(reasonFor(on, NONE), 'Turn on Kaggle in Setup to transcribe your recording.');
  assert.equal(getItem(db, contentId).state_reason, 'Turn on Kaggle in Setup to transcribe your recording.');
  assert.equal(reasonFor(settingsFor(db, { cloud: { enabled: false } }), KAGGLE), 'Turn on Kaggle in Setup to transcribe your recording.');
  assert.match(reasonFor(on, KAGGLE, { ...take, viaPhone: true }), /laptop/);
  assert.match(reasonFor(settingsFor(db, { cloud: { enabled: true }, aiEdit: { fromRecorder: false } }), KAGGLE), /Press Transcribe/);
  assert.match(reasonFor(settingsFor(db, { cloud: { enabled: true }, aiEdit: { fromRecorder: true, engine: 'points' } }), KAGGLE), /lines engine/);
  const scripted = scriptVideo(db, on);
  assert.equal(noteRecordingNotStarted(db, on, NONE, { ...take, contentId: scripted }), null, 'a script video is not told this');
  assert.equal(noteRecordingNotStarted(db, on, NONE, { ...take, kind: 'presenter_video' }), null);
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", contentId);
  assert.equal(noteRecordingNotStarted(db, on, NONE, take), null, 'an approved video is not cut again');
});

test('a chain transcription that fails on a recording item says so plainly; a script video is unchanged', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const { contentId } = createRecording(db, settings, {});
  // A take never measured whose file is gone: the transcription fails on this PC before anything goes to Kaggle.
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at) VALUES (?, 'take_video', ?, 'gone.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?)", newId('ast'), path.join(paths.uploads, 'gone-for-good.mp4'), contentId, nowIso());
  const handlers = createHandlers({ db, secrets: KAGGLE, getSettings: () => settings });
  const ctx = { log: () => {}, job: { id: 'job_t' }, heartbeat: () => {} };
  await assert.rejects(Promise.resolve(handlers['takes.transcribe']({ contentId, chain: true }, ctx)));
  assert.equal(getItem(db, contentId).state_reason, TRANSCRIBE_FAILED);
  assert.equal(TRANSCRIBE_FAILED, 'Transcription did not finish. Press Transcribe to try again.');
  const scripted = scriptVideo(db, settings);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at) VALUES (?, 'take_video', ?, 'gone.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?)", newId('ast'), path.join(paths.uploads, 'gone-too.mp4'), scripted, nowIso());
  await assert.rejects(Promise.resolve(handlers['takes.transcribe']({ contentId: scripted, chain: true }, ctx)));
  assert.notEqual(getItem(db, scripted).state_reason, TRANSCRIBE_FAILED);
});

test('a recording item is never rendered as recorded, whatever step failed: the reason is kept for him', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  assert.equal(renderAsRecorded(db, contentId, 'the transcription failed'), null);
  assert.match(getItem(db, contentId).state_reason, /the transcription failed/);
  noChainJobs(db);
});

test('when his lines cannot be made (a recording too short) the chain stops and the video says why', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const tiny = [{ text: 'Hi', start: 0.2, end: 0.5 }, { text: 'dosto.', start: 0.6, end: 0.9 }];
  const { contentId, versionId } = recordingVideo(db, settings, { words: tiny });
  assert.throws(() => afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] }), /too short/);
  assert.match(getItem(db, contentId).state_reason, /^Your edit could not be made: This recording is too short/);
  assert.throws(() => afterTranscribe(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] }), /too short/);
  // The auto chain's fallback (asRecordedOnError) runs next: it renders nothing and keeps the exact reason.
  assert.equal(renderAsRecorded(db, contentId, 'the next step could not start'), null);
  assert.match(getItem(db, contentId).state_reason, /^Your edit could not be made: This recording is too short/);
  assert.equal(currentVersion(db, contentId).id, versionId);
  noChainJobs(db);
});

test('a script video is unchanged: its chain queues the plan as before', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const contentId = scriptVideo(db, settings);
  assert.deepEqual(afterTranscribeChain(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] }), { next: 'takes.plan' });
  assert.equal(jobsOf(db, 'takes.plan').length, 1);
  assert.deepEqual(afterTranscribe(db, contentId, { transcribed: 1, where: 'kaggle', notKept: [] }), { next: 'takes.plan' });
});

test('startRecordingEdit: refuses a video with no heard words, a locked video and a script video; uses the newest heard take', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const empty = recordingVideo(db, settings);
  assert.throws(() => startRecordingEdit(db, empty.contentId), (e) => e.status === 422 && /no words/i.test(e.message));
  const locked = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", locked.contentId);
  assert.throws(() => startRecordingEdit(db, locked.contentId), (e) => e.status === 409);
  const scripted = scriptVideo(db, settings);
  addTake(db, scripted, { words: FIXTURE_WORDS });
  assert.throws(() => startRecordingEdit(db, scripted), (e) => e.status === 409 && /recording/i.test(e.message));
  const two = recordingVideo(db, settings, { words: FIXTURE_WORDS.slice(0, 40) });
  const newer = addTake(db, two.contentId, { words: FIXTURE_WORDS });
  db.run("UPDATE assets SET created_at = '2999-01-01T00:00:00.000Z' WHERE id = ?", newer);
  const res = startRecordingEdit(db, two.contentId);
  assert.ok(currentVersion(db, two.contentId).package.takePlan.lines.every((l) => l.takeId === newer));
  assert.equal(res.lines, currentVersion(db, two.contentId).package.takePlan.lines.length);
});

test('transcribing a recording item sends no script to Whisper (empty prompt); a script video still sends its script', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, takeId } = recordingVideo(db, settings);
  const prompts = [];
  const asr = async ({ files, prompt }) => {
    prompts.push(prompt);
    return { results: Object.fromEntries(files.map((f) => [f.name, { hindi: { words: [{ w: ' aaj', s: 0.4, e: 0.7 }, { w: ' hum', s: 0.8, e: 1.1 }] } }])), cleanup: null };
  };
  const measure = async () => ({ seconds: 0, stretches: [] });
  const r = await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId, kaggleClient: {}, asr, measure });
  assert.equal(r.where, 'kaggle');
  assert.equal(prompts[0], '', 'the placeholder narration must not steer Whisper');
  assert.ok(parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', takeId).meta_json, {}).transcript);
  const scripted = scriptVideo(db, settings);
  addTake(db, scripted);
  await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: scripted, kaggleClient: {}, asr, measure });
  assert.ok(prompts[1].length > 20, 'a script video keeps its script as the prompt');
});

test('heard on this PC, a recording item gets no key terms from its placeholder', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('ast')}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=16000:d=1', '-c:a', 'aac', file]);
  const { contentId, takeId } = recordingVideo(db, settings, { file });
  const take = { ...db.get('SELECT * FROM assets WHERE id = ?', takeId), meta: {} };
  const seen = [];
  const hearing = async ({ keyterms }) => { seen.push(keyterms); return { heard: { words: [{ text: 'aaj', start: 0.1, end: 0.4 }] } }; };
  await hearOnPc({ take, pkg: currentVersion(db, contentId).package, settings, log: () => {}, hearing });
  assert.deepEqual(seen[0], []);
  const scripted = { ...currentVersion(db, contentId).package, generation: { method: 'template', provider: 'template', model: null, at: nowIso() }, scenes: currentVersion(db, contentId).package.scenes.map((s) => ({ ...s, narration: 'Claude and Gemini compared.' })) };
  await hearOnPc({ take, pkg: scripted, settings, log: () => {}, hearing });
  assert.deepEqual(seen[1], ['Claude', 'Gemini']);
});
