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
import { createRecording, isRecordingItem, startRecordingEdit, RECORDING_NOTE, EDIT_READY } from '../src/content/recording-start.js';
import { isRecordingOrigin } from '../src/content/recording-package.js';
import { afterTranscribe, afterTranscribeChain, queueUploadChain, renderAsRecorded, uploadSettleMs, UPLOAD_SETTLE_MS } from '../src/content/recording-route.js';
import { hearOnPc, transcribeTakes } from '../src/content/takes-job.js';
import { scriptLines } from '../src/edit/lines.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { FIXTURE_WORDS } from './recording-60s-fixture.js';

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

test('a recording item uploads with no wait (one file is the whole recording); a script video keeps its settle time', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId } = createRecording(db, settings, {});
  const scripted = scriptVideo(db, settings);
  assert.equal(uploadSettleMs(db, contentId), 0);
  assert.equal(uploadSettleMs(db, scripted), UPLOAD_SETTLE_MS);
  assert.equal(isRecordingItem(db, scripted), false);
  assert.equal(isRecordingItem(db, 'cnt_missing'), false);
  const now = Date.parse('2026-12-10T10:00:00.000Z');
  const job = queueUploadChain(db, contentId, { takeId: 'ast_a', now, settleMs: uploadSettleMs(db, contentId) });
  assert.equal(job.run_after, new Date(now).toISOString(), 'starts at once');
  assert.equal(queueUploadChain(db, scripted, { takeId: 'ast_b', now }).run_after, new Date(now + UPLOAD_SETTLE_MS).toISOString(), 'default unchanged');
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

test('a PC transcript on a recording item stops as today and says why: no new version, no render as recorded', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const { contentId, versionId } = recordingVideo(db, settings, { words: FIXTURE_WORDS });
  assert.deepEqual(afterTranscribeChain(db, contentId, { transcribed: 1, where: 'pc', notKept: [] }), { chainStopped: 'kaggle_failed' });
  assert.match(getItem(db, contentId).state_reason, /Kaggle could not transcribe/);
  const auto = afterTranscribe(db, contentId, { transcribed: 1, where: 'pc', notKept: [] });
  assert.equal(auto.chainStopped, 'kaggle_failed');
  assert.ok(!auto.renderedAsRecorded);
  assert.match(getItem(db, contentId).state_reason, /Kaggle could not transcribe/);
  assert.equal(currentVersion(db, contentId).id, versionId, 'no new version');
  noChainJobs(db);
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
