// Before a cloud render his recording is heard on this PC by Deepgram (when Setup times captions with it and its
// key is saved) and the words are kept with the recording, because the cloud gets no keys and its small Whisper
// cannot follow Hinglish (src/cloud/prehear.js). Deepgram is faked here: nothing leaves the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { savedTranscript } from '../src/media/transcript.js';
import { ffmpegVersion, locateFfmpeg } from '../src/media/ffmpeg.js';
import { hearForCloud, recordingFor, transcriptWords } from '../src/cloud/prehear.js';

const KEYS = { has: (n) => n === 'deepgram_api_key' || n === 'kaggle_api_token', get: async (n) => `test-${n}` };
const NO_DEEPGRAM = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };

/** A video with a 3-second voice upload (a real WAV: the PC measures it before hearing it). */
function videoWithNarration(db, settings, language = 'en') {
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, { ...packageFromIdea(idea, settings), language }, { createdBy: 'template' });
  const id = newId('ast');
  const file = path.join(paths.uploads, `${id}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const made = spawnSync(locateFfmpeg().ffmpeg, ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', '-ar', '48000', '-ac', '1', file]);
  assert.equal(made.status, 0, String(made.stderr));
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, voice_consent, content_id, created_at) VALUES (?, 'audio_narration', ?, 'narration.wav', 'x', 'user_upload', 'owned', 1, ?, ?)", id, file, item.id, nowIso());
  return { contentId: item.id, assetId: id };
}

const WORDS = [
  { text: 'Namaste', start: 0.2, end: 0.6, confidence: 0.9 },
  { text: 'doston,', start: 0.62, end: 1.0, confidence: 0.8 },
  { text: '<>', start: 1.1, end: 1.2 },
  { text: '...', start: 1.2, end: 1.3 },
  { text: 'ChatGPT', start: 1.4, end: 2.1 },
];
const fakeDeepgram = (calls, words = WORDS) => async (wav, opts) => {
  calls.push({ wav, keyterms: opts.keyterms, apiKey: opts.apiKey, exists: fs.existsSync(wav) });
  return { words, engine: 'Deepgram Nova-3 (multi)', text: '', ms: 5 };
};
const needs = !ffmpegVersion() && 'needs FFmpeg';

test('transcriptWords: plain words a caption can show, in order; marks and empty bits dropped', () => {
  assert.deepEqual(transcriptWords(WORDS).map((w) => w.text), ['Namaste', 'doston,', 'ChatGPT']);
  assert.equal(transcriptWords(WORDS)[0].confidence, undefined, 'only text and times are kept');
  assert.deepEqual(transcriptWords([{ text: 'x', start: 2, end: 1 }, { text: 'y', start: Number.NaN, end: 1 }]), []);
});

test('hearForCloud: the recording is heard once on this PC and its words kept with it', { skip: needs }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { timing: { method: 'deepgram' } } });
  const c = videoWithNarration(db, settings);
  const calls = [];
  const logs = [];
  const r = await hearForCloud({ db, secrets: KEYS, settings, contentIds: [c.contentId], log: (m) => logs.push(m), deepgram: fakeDeepgram(calls) });
  assert.deepEqual(r.heard, [c.contentId]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].apiKey, 'test-deepgram_api_key');
  assert.ok(calls[0].exists, 'the sound handed over is a real file');
  assert.ok(!fs.existsSync(calls[0].wav), 'and it is gone afterwards');
  const asset = db.get('SELECT * FROM assets WHERE id = ?', c.assetId);
  const saved = savedTranscript(asset);
  assert.deepEqual(saved.words.map((w) => w.text), ['Namaste', 'doston,', 'ChatGPT']);
  assert.equal(saved.provenance.method, 'asr');
  assert.equal(saved.clock, null, 'on the sound\'s own clock, the one the render times from');
  assert.match(saved.provenance.source, /Deepgram Nova-3 \(multi\), heard on this PC before the cloud render/);
  assert.match(logs.join('\n'), /3 words heard on this PC by Deepgram/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'asset.transcript' AND target = ?", c.assetId).n, 1);
  // A second cloud render of the same recording uses the saved words: Deepgram is not asked again.
  const again = await hearForCloud({ db, secrets: KEYS, settings, contentIds: [c.contentId], deepgram: fakeDeepgram(calls) });
  assert.deepEqual(again.heard, []);
  assert.equal(calls.length, 1);
});

test('offline speech is heard before cloud rendering with no speech-service key or upload', { skip: needs }, async () => {
  const db = freshDb('offline-prehear');
  try {
    const settings = settingsFor(db, { audience: { language: 'hinglish' }, production: { timing: { method: 'faster-whisper' } } });
    const c = videoWithNarration(db, settings, 'hinglish');
    let calls = 0;
    const offlineAsr = async (wav, opts) => {
      calls++;
      assert.equal(fs.existsSync(wav), true);
      assert.equal(opts.language, 'hindi');
      return { engine: 'faster-whisper-cpu-int8', clock: 'file', words: [{ text: 'नमस्ते', start: 0.2, end: 0.6 }, { text: 'ChatGPT', start: 0.8, end: 1.3 }] };
    };
    const secrets = { has() { throw new Error('no keys'); }, get() { throw new Error('no keys'); } };
    const logs = [];
    const r = await hearForCloud({ db, settings, secrets, contentIds: [c.contentId], offlineAsr, deepgram: () => { throw new Error('no cloud ASR'); }, log: (m) => logs.push(m) });
    assert.deepEqual(r.heard, [c.contentId], logs.join('\n'));
    const transcript = savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', c.assetId));
    assert.equal(transcript.words[0].text, 'namaste');
    assert.equal(transcript.words[0].start, 0.2);
    assert.equal(transcript.clock, null, 'the temporary normalized WAV clock is not mislabeled as the original camera file clock');
    assert.match(transcript.provenance.source, /faster-whisper-cpu-int8/);
    await hearForCloud({ db, settings, secrets, contentIds: [c.contentId], offlineAsr });
    assert.equal(calls, 1, 'later cloud renders use the saved transcript');
  } finally { db.close(); }
});

test('hearForCloud: nothing is sent unless Setup times captions with Deepgram and its key is saved', { skip: needs }, async () => {
  const db = freshDb();
  const calls = [];
  const whisper = settingsFor(db, { production: { timing: { method: 'whisper' } } });
  const c = videoWithNarration(db, whisper);
  assert.match((await hearForCloud({ db, secrets: KEYS, settings: whisper, contentIds: [c.contentId], deepgram: fakeDeepgram(calls) })).skipped, /not set to Deepgram/);
  const dg = settingsFor(db, { production: { timing: { method: 'deepgram' } } });
  assert.match((await hearForCloud({ db, secrets: NO_DEEPGRAM, settings: dg, contentIds: [c.contentId], deepgram: fakeDeepgram(calls) })).skipped, /no Deepgram key/);
  assert.equal(calls.length, 0);
  assert.equal(savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', c.assetId)), null);
});

test('hearForCloud: a recording with its own transcript (a clip AI Edit joined) is left alone; Deepgram down never fails the render', { skip: needs }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { timing: { method: 'deepgram' } } });
  const joined = videoWithNarration(db, settings);
  const own = { source: 'Whisper large-v3 (faster-whisper, fp16) on Kaggle, joined line by line', method: 'asr', clock: 'file', words: [{ text: 'haan', start: 0.1, end: 0.4 }] };
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ transcript: own }), joined.assetId);
  const down = videoWithNarration(db, settings);
  const calls = [];
  const logs = [];
  const failing = async (wav, opts) => { calls.push(opts); throw new Error('Deepgram could not be reached (ETIMEDOUT)'); };
  const r = await hearForCloud({ db, secrets: KEYS, settings, contentIds: [joined.contentId, down.contentId], log: (m, _d, level) => logs.push(`${level ?? 'info'}: ${m}`), deepgram: failing });
  assert.deepEqual(r.heard, []);
  assert.equal(calls.length, 1, 'only the recording without words was sent');
  assert.deepEqual(parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', joined.assetId).meta_json, {}).transcript, own);
  assert.match(logs.join('\n'), /warn: narration\.wav: not heard before the cloud render \(Deepgram could not be reached \(ETIMEDOUT\)\); the cloud times it itself/);
  assert.equal(savedTranscript(db.get('SELECT * FROM assets WHERE id = ?', down.assetId)), null);
});

test('recordingFor: the camera or avatar clip a version names, else the newest voice upload', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  const pkg = packageFromIdea(idea, settings);
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_cam1', 'presenter_video', 'C:/x/cam.mp4', 'cam.mp4', 'x', 'user_upload', 'owned', ?, ?)", item.id, nowIso());
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_voice1', 'audio_narration', 'C:/x/v.wav', 'v.wav', 'x', 'user_upload', 'owned', ?, ?)", item.id, nowIso());
  assert.equal(recordingFor(db, item.id, { ...pkg, presenter: { mode: 'camera', assetId: 'ast_cam1', focusY: 0.4 } }).id, 'ast_cam1');
  assert.equal(recordingFor(db, item.id, { ...pkg, presenter: { mode: 'camera', assetId: null, focusY: 0.4 } }), null, 'a camera video without its clip yet');
  assert.equal(recordingFor(db, item.id, { ...pkg, presenter: { mode: 'none', assetId: null, focusY: 0.4 } }).id, 'ast_voice1');
  // A package naming one of his takes (or another video's clip) as the camera clip: never heard for the cloud (a take's
  // sound never goes to Deepgram; the render refuses such a file anyway).
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_take1', 'take_video', 'C:/x/t.mp4', 't.mp4', 'x', 'user_upload', 'owned', ?, ?)", item.id, nowIso());
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_cam2', 'presenter_video', 'C:/x/c2.mp4', 'c2.mp4', 'x', 'user_upload', 'owned', 'cnt_other1', ?)", nowIso());
  assert.equal(recordingFor(db, item.id, { ...pkg, presenter: { mode: 'camera', assetId: 'ast_take1', focusY: 0.4 } }), null);
  assert.equal(recordingFor(db, item.id, { ...pkg, presenter: { mode: 'camera', assetId: 'ast_cam2', focusY: 0.4 } }), null);
  assert.equal(recordingFor(db, item.id, { ...pkg, presenter: { mode: 'avatar', assetId: 'ast_cam1', focusY: 0.4 } }), null, 'an avatar video names an avatar clip');
});
