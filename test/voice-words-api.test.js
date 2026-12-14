// W0.3 step 4: GET /api/voice-words/pending and POST /api/voice-words. Tests 13 and 14 of the investigation's 4.4, plus the input checks.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-words-api.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter } from '../src/web/http.js';
import { registerVoiceWords, MAX_BATCH } from '../src/web/api-voice-words.js';
import { queueVoiceRun, getVoiceRun, transliterateVoice } from '../src/cloud/voice-runs.js';
import { saveWords } from '../src/voice/dictionary.js';

const noSecrets = { has: () => false, get: async () => null };
const SCENES = [{ id: 's1', narration: 'Kya hai apk? Knobs hai.' }];

function installZonos() {
  const dir = path.join(paths.data, `vwa-tool-${process.pid}`);
  const ref = path.join(paths.data, `vwa-ref-${process.pid}`);
  for (const f of ['bin/llama-tts.exe', 'ZONOS3-Mini-AD-Q4_K_M.gguf', 'mmproj.gguf']) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), 'x');
  }
  fs.mkdirSync(ref, { recursive: true });
  fs.writeFileSync(path.join(ref, 'ref_plus.wav'), 'x');
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ zonosDir: dir, risoVoiceRefDir: ref }));
}

function world() {
  installZonos();
  const db = freshDb('vw-api');
  const settings = settingsFor(db, { 'production.voice': { provider: 'kokoro' } });
  const item = createContentItem(db, { title: 'Words', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, { ...pkg, voice: { engine: 'zonos' } }, { createdBy: 'test' });
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, scenes: SCENES }), v.id);
  saveWords(db, [{ word: 'hai', dev: 'है' }, { word: 'kya', dev: 'क्या' }], 'seed');
  const router = createRouter();
  registerVoiceWords(router, { db, secrets: noSecrets, getSettings: () => settingsFor(db) });
  return { db, settings, router, contentId: item.id, versionId: v.id };
}

function request(router, method, url, body, extra = {}) {
  const buf = body === undefined ? Buffer.alloc(0) : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const req = new Readable({ read() {} });
  Object.assign(req, { method, headers: {}, ...extra });
  process.nextTick(() => { if (buf.length) req.push(buf); req.push(null); });
  const parsed = new URL(url, 'http://localhost');
  const res = { status: 200, body: null, writeHead(s) { this.status = s; }, end(b) { this.body = b; } };
  const match = router.match(method, parsed.pathname);
  return new Promise((resolve) => { resolve(match.handler(req, res, match.params, parsed)); }).then(
    () => ({ status: res.status, ...JSON.parse(res.body) }),
    (err) => ({ status: err.status ?? 500, ok: false, error: { code: err.code, message: err.message, details: err.details } }),
  );
}

/** A run that stopped on its unknown words (the provider was down). */
async function stopped(w) {
  const { runId } = queueVoiceRun(w.db, w.settings, noSecrets, { contentId: w.contentId, versionId: w.versionId, refAssetId: null, engine: 'zonos' });
  await transliterateVoice({ db: w.db, secrets: noSecrets, settings: w.settings, runId, log: () => {}, call: async () => { throw new Error('quota'); } });
  assert.equal(getVoiceRun(w.db, runId).result.code, 'needs_words');
  return runId;
}

test('pending: lists the unknown words with their counts and whether the last run stopped on them', async () => {
  const w = world();
  let r = await request(w.router, 'GET', `/api/voice-words/pending?contentId=${w.contentId}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.words.map((x) => [x.word, x.times, x.firstLine]), [['apk', 1, 1], ['Knobs', 1, 1]]);
  assert.equal(r.data.stopped, false);
  await stopped(w);
  r = await request(w.router, 'GET', `/api/voice-words/pending?contentId=${w.contentId}`);
  assert.equal(r.data.stopped, true);
});

test('pending: a missing or odd contentId is refused, an unknown video is 404', async () => {
  const w = world();
  assert.equal((await request(w.router, 'GET', '/api/voice-words/pending')).status, 422);
  assert.equal((await request(w.router, 'GET', '/api/voice-words/pending?contentId=a%20b')).status, 422);
  assert.equal((await request(w.router, 'GET', '/api/voice-words/pending?contentId=nope')).status, 404);
});

test('owner spelling is saved and the next run needs no provider', async () => {
  const w = world();
  const first = await stopped(w);
  const r = await request(w.router, 'POST', '/api/voice-words', { contentId: w.contentId, makeAgain: true, words: [{ word: 'apk', dev: 'एपीके' }, { word: 'Knobs', dev: 'नॉब्स' }] });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(r.data.saved, 2);
  assert.ok(r.data.runId && r.data.runId !== first, 'the voice was queued again');
  const rows = w.db.all("SELECT rom_key, source, status FROM voice_words WHERE source = 'owner' ORDER BY rom_key").map((x) => ({ ...x }));
  assert.deepEqual(rows, [{ rom_key: 'apk', source: 'owner', status: 'confirmed' }, { rom_key: 'knobs', source: 'owner', status: 'confirmed' }]);
  await transliterateVoice({ db: w.db, secrets: noSecrets, settings: w.settings, runId: r.data.runId, log: () => {}, call: async () => { throw new Error('the provider was called'); } });
  assert.equal(getVoiceRun(w.db, r.data.runId).status, 'uploading');
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'voice.words'").n, 1);
});

test('words saved but the voice cannot start: the answer says so, with the plain reason (not a generic error)', async () => {
  const w = world();
  await stopped(w);
  fs.writeFileSync(path.join(paths.data, 'local-tools.json'), JSON.stringify({ zonosDir: path.join(paths.data, 'gone-tool'), risoVoiceRefDir: path.join(paths.data, 'gone-ref') }));
  const r = await request(w.router, 'POST', '/api/voice-words', { contentId: w.contentId, makeAgain: true, words: [{ word: 'apk', dev: 'एपीके' }, { word: 'Knobs', dev: 'नॉब्स' }] });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(r.data.saved, 2);
  assert.equal(r.data.runId, null);
  assert.match(r.data.notStarted, /ZONOS is not set up/);
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM voice_words WHERE source = ?', 'owner').n, 2, 'the words stay saved');
  installZonos();
});

test('owner spelling outside the vocab is refused with the bad letters named, and nothing is saved', async () => {
  const w = world();
  const r = await request(w.router, 'POST', '/api/voice-words', { words: [{ word: 'good', dev: 'गुड' }, { word: 'apk', dev: '中文' }] });
  assert.equal(r.status, 400);
  assert.match(r.error.message, /中/);
  assert.deepEqual(r.error.details.bad.map((x) => [x.word, x.chars]), [['apk', ['中', '文']]]);
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM voice_words WHERE source = ?', 'owner').n, 0);
});

test('a refused batch names every bad word, and a too-long word is named with its own reason', async () => {
  const w = world();
  const long = 'q'.repeat(41);
  const r = await request(w.router, 'POST', '/api/voice-words', { words: [{ word: 'good', dev: 'गुड' }, { word: long, dev: 'ए' }, { word: 'apk', dev: '中' }] });
  assert.equal(r.status, 400);
  assert.match(r.error.message, /2 words cannot be saved/);
  assert.match(r.error.message, new RegExp(long.slice(0, 20)));
  assert.match(r.error.message, /"apk"/);
  assert.deepEqual(r.error.details.bad.map((x) => [x.word, x.code, x.chars]), [[long.slice(0, 40), 'voice_word_long', []], ['apk', 'voice_dev_chars', ['中']]]);
  const one = await request(w.router, 'POST', '/api/voice-words', { words: [{ word: long, dev: 'ए' }] });
  assert.equal(one.status, 400);
  assert.equal(one.error.code, 'voice_word_long');
  assert.ok(one.error.details?.bad?.length === 1, 'details are never null');
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM voice_words WHERE source = ?', 'owner').n, 0);
});

test('every input is checked: empty, long, wrong type, too many, bad JSON, too big', async () => {
  const w = world();
  const post = (b) => request(w.router, 'POST', '/api/voice-words', b);
  assert.equal((await post({ words: [{ word: 'apk', dev: '   ' }] })).status, 400, 'an empty spelling');
  assert.equal((await post({ words: [{ word: '!!', dev: 'एपीके' }] })).status, 400, 'no word');
  assert.equal((await post({ words: [{ word: 'a'.repeat(41), dev: 'ए' }] })).status, 400, 'a long word');
  assert.equal((await post({ words: [{ word: 'apk', dev: 'ए'.repeat(61) }] })).status, 400, 'a long spelling');
  assert.equal((await post({ words: [{ word: 'apk', dev: 5 }] })).status, 422, 'a number for text');
  assert.equal((await post({ words: [] })).status, 422);
  assert.equal((await post({})).status, 422);
  const many = Array.from({ length: MAX_BATCH + 1 }, (_, i) => ({ word: `w${i}`, dev: 'ए' }));
  assert.equal((await post({ words: many })).status, 422, 'a batch over the cap');
  assert.equal((await post('{not json')).status, 400);
  assert.equal((await post(' '.repeat(100_001))).status, 413, 'a body over the limit');
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM voice_words WHERE source = ?', 'owner').n, 0);
});

test('make again needs a run that stopped on words, a valid video, and the laptop', async () => {
  const w = world();
  const words = [{ word: 'apk', dev: 'एपीके' }, { word: 'knobs', dev: 'नॉब्स' }];
  const none = await request(w.router, 'POST', '/api/voice-words', { contentId: w.contentId, makeAgain: true, words });
  assert.equal(none.status, 409);
  assert.equal(w.db.get('SELECT COUNT(*) AS n FROM voice_words WHERE source = ?', 'owner').n, 0, 'nothing saved when there was nothing to remake');
  assert.equal((await request(w.router, 'POST', '/api/voice-words', { makeAgain: true, words })).status, 422, 'no contentId');
  await stopped(w);
  const phone = await request(w.router, 'POST', '/api/voice-words', { contentId: w.contentId, makeAgain: true, words }, { viaPhone: true });
  assert.equal(phone.status, 403);
  const plain = await request(w.router, 'POST', '/api/voice-words', { words }, { viaPhone: true });
  assert.equal(plain.status, 200, 'saving words alone works from the phone');
  assert.equal(plain.data.runId, null);
});

test('a paired phone cannot write words at all (the phone rules block the route)', async () => {
  const { phoneBlocked } = await import('../src/web/phone.js');
  assert.equal(phoneBlocked('POST', '/api/voice-words'), true);
  assert.equal(phoneBlocked('GET', '/api/voice-words/pending'), false, 'reading the list is fine');
});
