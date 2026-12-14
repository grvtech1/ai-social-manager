// W0.3 step 3: a ZONOS voice run takes its Hindi spellings from the dictionary; only unknown words go to the provider;
// a provider that fails stops the run with the word list ("needs words"). Tests 8 to 12, 18 and 21 of the investigation's 4.4.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-words-run.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { queueVoiceRun, getVoiceRun, transliterateVoice, publicVoiceRun } from '../src/cloud/voice-runs.js';
import { transliterateWords, transliterate } from '../src/voice/transliterate.js';
import { saveWords } from '../src/voice/dictionary.js';

const noSecrets = { has: () => false, get: async () => null };
const quiet = () => {};
const QUOTA = 'Gemini free daily quota spent (429 RESOURCE_EXHAUSTED)';
const SCENES = [
  { id: 's1', narration: 'Kya hai apk? Knobs hai.' },
  { id: 's2', narration: 'Nahi, 16 apk.' },
];

function installZonos() {
  const dir = path.join(paths.data, `vw-tool-${process.pid}`);
  const ref = path.join(paths.data, `vw-ref-${process.pid}`);
  for (const f of ['bin/llama-tts.exe', 'ZONOS3-Mini-AD-Q4_K_M.gguf', 'mmproj.gguf']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x');
  }
  fs.mkdirSync(ref, { recursive: true });
  fs.writeFileSync(path.join(ref, 'ref_plus.wav'), 'x');
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ zonosDir: dir, risoVoiceRefDir: ref }));
}

/** A queued ZONOS run over SCENES. `known` words are in the table already. */
function queued(known = ['hai', 'kya', 'nahi']) {
  installZonos();
  const db = freshDb('vw-run');
  const settings = settingsFor(db, { 'production.voice': { provider: 'kokoro' } });
  const item = createContentItem(db, { title: 'Words', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, { ...pkg, voice: { engine: 'zonos' } }, { createdBy: 'test' });
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes: SCENES }), v.id);
  saveWords(db, known.map((word) => ({ word, dev: `${word}-dev`, engine: 'any' })), 'seed');
  const { runId } = queueVoiceRun(db, settings, noSecrets, { contentId: item.id, versionId: v.id, refAssetId: null, engine: 'zonos' });
  return { db, settings, runId, contentId: item.id };
}

const run = (t, call) => transliterateVoice({ db: t.db, secrets: noSecrets, settings: t.settings, runId: t.runId, log: quiet, call });
const asked = (user) => [...user.matchAll(/^Word: (.+)$/gm)].map((m) => m[1]);
/** A provider that spells each asked word as "<word>-dev" and notes every call. */
const helper = (calls = []) => async ({ user, ...rest }) => {
  calls.push({ user, ...rest });
  return { data: { words: asked(user).map((w) => ({ rom: w, dev: `${w}-dev` })) } };
};
/** Swap the narration of the queued version's scenes (the other package fields stay). */
function withScenes(t, scenes) {
  const row = t.db.get('SELECT id, package_json FROM content_versions WHERE content_id = ?', t.contentId);
  t.db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(row.package_json), scenes }), row.id);
}
const count = (db) => db.get('SELECT COUNT(*) AS n FROM voice_words').n;

test('no provider call when every word is known', async () => {
  const t = queued(['hai', 'kya', 'nahi', 'apk', 'knobs']);
  const r = await run(t, async () => { throw new Error('the provider was called'); });
  assert.equal(getVoiceRun(t.db, t.runId).status, 'uploading', JSON.stringify(r));
  const units = getVoiceRun(t.db, t.runId).units;
  assert.deepEqual(units[0].tokens.map((x) => x.rom), ['Kya', 'hai', 'apk?', 'Knobs', 'hai.']);
  assert.equal(units[1].tokens[1].dev, 'सोलह', 'the number comes from the fixed table');
});

test('only unknown words go to the provider, with no script lines', async () => {
  const t = queued();
  const calls = [];
  await run(t, helper(calls));
  assert.equal(calls.length, 1);
  assert.deepEqual(asked(calls[0].user), ['apk', 'knobs']);
  assert.doesNotMatch(calls[0].user, /Kya|Nahi|hai/i, 'no other word of the lines is sent');
  assert.equal(calls[0].task, 'transliterate', 'the same task name, so the same private path and the same cost row');
  assert.equal(getVoiceRun(t.db, t.runId).status, 'uploading');
  const row = t.db.get("SELECT dev, source, status, engine FROM voice_words WHERE rom_key = 'apk'");
  assert.deepEqual({ ...row }, { dev: 'apk-dev', source: 'ai', status: 'proposed', engine: 'zonos' });
});

test('words he typed are used by the next run with no provider', async () => {
  const t = queued();
  saveWords(t.db, [{ word: 'apk', dev: 'एपीके', engine: 'zonos' }, { word: 'knobs', dev: 'नॉब्स', engine: 'zonos' }], 'owner');
  await run(t, async () => { throw new Error('the provider was called'); });
  const got = getVoiceRun(t.db, t.runId);
  assert.equal(got.status, 'uploading');
  assert.equal(got.units[0].tokens[2].dev, 'एपीके');
});

test('a provider answer for a word nobody asked is refused', async () => {
  const t = queued();
  const before = count(t.db);
  const extra = async ({ user }) => ({ data: { words: [...asked(user), 'surprise'].map((w) => ({ rom: w, dev: 'वर्ड' })) } });
  await assert.rejects(transliterateWords(['apk'], { call: extra }), (e) => e.code === 'transliterate_words_extra');
  await run(t, extra);
  assert.equal(getVoiceRun(t.db, t.runId).result.code, 'needs_words');
  assert.equal(count(t.db), before, 'nothing was saved');
});

test('a provider row with a bad Hindi letter is refused alone: the good row is kept and the bad word stays on the list', async () => {
  const t = queued();
  const before = count(t.db);
  const mixed = async ({ user }) => ({ data: { words: asked(user).map((w) => ({ rom: w, dev: w === 'knobs' ? '中' : 'एपीके' })) } });
  const got = await transliterateWords(['apk', 'knobs'], { call: mixed });
  assert.deepEqual(got, { spelled: [{ word: 'apk', dev: 'एपीके' }], refused: [{ word: 'knobs', code: 'transliterate_vocab' }] });
  await run(t, mixed);
  const r = getVoiceRun(t.db, t.runId);
  assert.equal(r.result.code, 'needs_words');
  assert.deepEqual(r.result.words.map((w) => w.key), ['knobs'], 'only the refused word is still on the list');
  assert.equal(count(t.db), before + 1, 'the good row was saved');
  assert.equal(t.db.get("SELECT dev FROM voice_words WHERE rom_key = 'apk'").dev, 'एपीके');
  assert.ok(!t.db.get("SELECT 1 FROM voice_words WHERE rom_key = 'knobs'"), 'the bad row was dropped');
});

test('a provider answer that leaves a word out refuses that word alone; one word twice is refused whole', async () => {
  const left = async () => ({ data: { words: [{ rom: 'apk', dev: 'एपीके' }] } });
  const got = await transliterateWords(['apk', 'knobs'], { call: left });
  assert.deepEqual(got.refused, [{ word: 'knobs', code: 'transliterate_words_missing' }]);
  const twice = async () => ({ data: { words: [{ rom: 'apk', dev: 'एपीके' }, { rom: 'APK', dev: 'एपीके' }] } });
  await assert.rejects(transliterateWords(['apk'], { call: twice }), (e) => e.code === 'transliterate_words_duplicate');
});

test('a word over the length cap is never sent to the provider and is listed as too long', async () => {
  const t = queued();
  const longWord = 'x'.repeat(41);
  withScenes(t, [{ id: 's1', narration: `Kya hai ${longWord} apk.` }]);
  const calls = [];
  await run(t, helper(calls));
  assert.equal(calls.length, 1);
  assert.deepEqual(asked(calls[0].user), ['apk'], 'the long word is not sent');
  const r = getVoiceRun(t.db, t.runId);
  assert.equal(r.result.code, 'needs_words');
  assert.deepEqual(r.result.words.map((w) => [w.key, w.tooLong]), [[longWord, true]]);
  assert.deepEqual(publicVoiceRun(r).needsWords.map((w) => w.tooLong), [true]);
});

test('when the only unknown word is too long the provider is not called at all', async () => {
  const t = queued(['hai', 'kya', 'nahi', 'apk', 'knobs']);
  withScenes(t, [{ id: 's1', narration: `Kya hai ${'y'.repeat(50)}.` }]);
  await run(t, async () => { throw new Error('the provider was called'); });
  const r = getVoiceRun(t.db, t.runId);
  assert.equal(r.result.code, 'needs_words');
  assert.equal(r.result.words.length, 1);
  assert.equal(r.result.words[0].tooLong, true);
});

test('provider down stops the run with the word list, not the quota error', async () => {
  const t = queued();
  const before = count(t.db);
  const r = await run(t, async () => { throw new Error(QUOTA); });
  assert.equal(r.status, 'failed');
  const got = getVoiceRun(t.db, t.runId);
  assert.equal(got.status, 'failed');
  assert.equal(got.result.code, 'needs_words');
  assert.deepEqual(got.result.words, [
    { key: 'apk', word: 'apk', times: 2, firstLine: 1 },
    { key: 'knobs', word: 'Knobs', times: 1, firstLine: 1 },
  ]);
  assert.match(got.error, /needs words/);
  assert.doesNotMatch(`${got.error} ${JSON.stringify(got.result)}`, /quota|429|Gemini/i);
  const reason = t.db.get('SELECT state_reason FROM content_items WHERE id = ?', t.contentId).state_reason;
  assert.match(reason, /needs words/);
  assert.doesNotMatch(reason, /quota|429|Gemini/i);
  assert.equal(count(t.db), before, 'no guess was written, the table is unchanged');
  assert.equal(got.units.length, 0, 'no voice units were made');
  const pub = publicVoiceRun(got);
  assert.deepEqual(pub.needsWords.map((w) => [w.word, w.times, w.firstLine]), [['apk', 2, 1], ['Knobs', 1, 1]]);
  assert.equal(t.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'voice.dispatch'").n, 0, 'nothing goes on to make a voice');
});

test('a run that failed some other way has no word list', async () => {
  const t = queued();
  t.db.run("UPDATE voice_runs SET status = 'failed', error = 'crashed' WHERE id = ?", t.runId);
  assert.deepEqual(publicVoiceRun(getVoiceRun(t.db, t.runId)).needsWords, []);
});

test('offline: a covered script makes tokens and a run with fetch removed', async () => {
  const t = queued(['hai', 'kya', 'nahi', 'apk', 'knobs']);
  const real = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('the network was used'); };
  try {
    await run(t, async () => { throw new Error('the provider was called'); });
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(getVoiceRun(t.db, t.runId).status, 'uploading');
});

test('transliterate word mismatch still caught (the whole-line path for the Kaggle engines)', async () => {
  const units = [{ id: 'u01', sceneId: 's1', text: 'Kya hai' }];
  const changed = async () => ({ data: { units: [{ id: 'u01', tokens: [{ dev: 'क्या', rom: 'Kya' }, { dev: 'है', rom: 'nahi' }] }] } });
  await assert.rejects(transliterate(units, [{ id: 's1', narration: 'Kya hai' }], { call: changed }), (e) => e.code === 'transliterate_word_mismatch');
});

test('a Kaggle engine run still uses the whole-line path (no dictionary)', async () => {
  const t = queued();
  t.db.run("UPDATE voice_runs SET engine = 'voxcpm2' WHERE id = ?", t.runId);
  const call = async ({ user }) => ({ data: { units: [...user.matchAll(/^Unit (u\d+) \(scene [^)]+\): (.+)$/gm)].map(([, id, text]) => ({ id, tokens: text.split(/\s+/).map((w) => ({ dev: w, rom: w })) })) } });
  await run(t, call);
  assert.equal(getVoiceRun(t.db, t.runId).status, 'uploading');
  assert.equal(count(t.db), 3, 'the table holds only the three seed rows: it was not used or grown');
});

test('a run he cancelled while the provider was answering stays cancelled and shows no word list', async () => {
  const t = queued();
  const r = await run(t, async () => {
    t.db.run("UPDATE voice_runs SET status = 'cancelled' WHERE id = ?", t.runId);
    throw new Error(QUOTA);
  });
  assert.deepEqual(r, { skipped: 'cancelled' });
  const got = getVoiceRun(t.db, t.runId);
  assert.equal(got.status, 'cancelled');
  assert.equal(got.result, null);
  assert.deepEqual(publicVoiceRun(got).needsWords, []);
});

test('a provider spelling that is empty or too long is refused for that word only', async () => {
  const blank = async ({ user }) => ({ data: { words: asked(user).map((w) => ({ rom: w, dev: '   ' })) } });
  assert.deepEqual((await transliterateWords(['apk'], { call: blank })).refused, [{ word: 'apk', code: 'transliterate_words_dev' }]);
  const long = async ({ user }) => ({ data: { words: asked(user).map((w) => ({ rom: w, dev: 'ए'.repeat(61) })) } });
  assert.deepEqual((await transliterateWords(['apk'], { call: long })).refused, [{ word: 'apk', code: 'transliterate_words_dev' }]);
});

test('queueing the voice again clears the "needs words" reason on the video, and only that reason', async () => {
  const t = queued();
  await run(t, async () => { throw new Error(QUOTA); });
  const reason = () => t.db.get('SELECT state_reason FROM content_items WHERE id = ?', t.contentId).state_reason;
  assert.match(reason(), /needs words/);
  queueVoiceRun(t.db, t.settings, noSecrets, { contentId: t.contentId, versionId: getVoiceRun(t.db, t.runId).version_id, refAssetId: null, engine: 'zonos' });
  assert.equal(reason(), null, 'the old stop reason is gone once the voice starts again');
  const u = queued();
  u.db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', 'Waiting for recording', u.contentId);
  u.db.run("UPDATE voice_runs SET status = 'failed' WHERE id = ?", u.runId);
  queueVoiceRun(u.db, u.settings, noSecrets, { contentId: u.contentId, versionId: getVoiceRun(u.db, u.runId).version_id, refAssetId: null, engine: 'zonos' });
  assert.equal(u.db.get('SELECT state_reason FROM content_items WHERE id = ?', u.contentId).state_reason, 'Waiting for recording', 'another reason stays');
});
