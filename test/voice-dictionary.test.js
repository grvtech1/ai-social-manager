// W0.3 step 2: the word dictionary (src/voice/dictionary.js). Tests 3 to 7, 15, 16, 17 of the investigation's 4.4.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-dictionary.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { wordKey, splitWord, resolveUnits, saveWords, lookupWords } from '../src/voice/dictionary.js';
import { HINDI_NUMBERS } from '../src/voice/numbers-hi.js';
import { checkVocab } from '../src/voice/vocab-check.js';
import { spokenText } from '../src/voice/zonos.js';

const rows = (db, list, source = 'seed', engine = 'any') => saveWords(db, list.map(([word, dev, readings]) => ({ word, dev, engine, readings })), source);
const unit = (id, text) => ({ id, sceneId: 's1', text });

test('wordKey strips edge punctuation and lower-cases', () => {
  assert.equal(wordKey('Hai.'), 'hai');
  assert.equal(wordKey('(Mamba),'), 'mamba');
  assert.equal(wordKey('gpt-4o'), 'gpt-4o', 'inside the word it stays');
  assert.equal(wordKey('—'), '', 'a mark alone is no word');
  assert.equal(wordKey('है।'), 'है', 'Hindi marks stay with the word');
});

test('splitWord keeps trailing mark for spokenText', () => {
  assert.deepEqual(splitWord('chalta?'), { lead: '', core: 'chalta', trail: '?' });
  assert.deepEqual(splitWord('"Kya,'), { lead: '"', core: 'Kya', trail: ',' });
});

test('resolveUnits fills tokens from the table', () => {
  const db = freshDb('vw-dict');
  rows(db, [['hai', 'है'], ['nahi', 'नहीं'], ['kya', 'क्या']]);
  const out = resolveUnits(db, [unit('u01', 'Kya hai?'), unit('u02', 'Nahi.')], 'zonos');
  assert.deepEqual(out.unknown, []);
  assert.deepEqual(out.units[0].tokens, [{ dev: 'क्या', rom: 'Kya' }, { dev: 'है', rom: 'hai?' }]);
  assert.deepEqual(out.units[1].tokens, [{ dev: 'नहीं', rom: 'Nahi.' }]);
  assert.equal(out.units[0].id, 'u01');
  assert.equal(out.units[0].text, 'Kya hai?', 'the unit keeps its own fields');
});

test('resolveUnits prefers the engine row over the any row', () => {
  const db = freshDb('vw-dict');
  rows(db, [['saath', 'साथ']], 'seed', 'any');
  rows(db, [['saath', 'साथ्']], 'owner', 'zonos');
  assert.equal(resolveUnits(db, [unit('u01', 'saath')], 'zonos').units[0].tokens[0].dev, 'साथ्');
  assert.equal(resolveUnits(db, [unit('u01', 'saath')], 'voxcpm2').units[0].tokens[0].dev, 'साथ');
});

test('resolveUnits lists unknown words once with unit ids', () => {
  const db = freshDb('vw-dict');
  rows(db, [['hai', 'है']]);
  const out = resolveUnits(db, [unit('u01', 'apk hai'), unit('u02', 'APK. apk'), unit('u03', 'hai knobs')], 'zonos');
  assert.equal(out.units, null, 'no half-made unit is handed on');
  assert.deepEqual(out.unknown.map((w) => w.key), ['apk', 'knobs']);
  const apk = out.unknown[0];
  assert.equal(apk.uses, 3);
  assert.deepEqual(apk.unitIds, ['u01', 'u02']);
  assert.equal(apk.word, 'apk', 'the word as first written');
  assert.equal(apk.firstLine, 1);
  assert.equal(out.unknown[1].firstLine, 3);
});

test('digits 0 to 100 come from the fixed table; others are unknown', () => {
  const db = freshDb('vw-dict');
  assert.equal(HINDI_NUMBERS.length, 101);
  const out = resolveUnits(db, [unit('u01', '16 aur 8')], 'zonos');
  assert.deepEqual(out.unknown.map((w) => w.key), ['aur']);
  rows(db, [['aur', 'और']]);
  const done = resolveUnits(db, [unit('u01', '16 aur 8,'), unit('u02', '100')], 'zonos');
  assert.deepEqual(done.units[0].tokens.map((t) => t.dev), ['सोलह', 'और', 'आठ']);
  assert.equal(done.units[1].tokens[0].dev, 'सौ');
  const odd = resolveUnits(db, [unit('u01', '7b q4 101 5.2 2017 007')], 'zonos');
  assert.deepEqual(odd.unknown.map((w) => w.key), ['7b', 'q4', '101', '5.2', '2017', '007']);
});

test('every fixed number is in the voice vocab and none repeats', () => {
  for (const [n, dev] of HINDI_NUMBERS.entries()) assert.ok(checkVocab(dev).ok, `${n}: ${dev}`);
  assert.equal(new Set(HINDI_NUMBERS).size, 101);
});

test('a row for a number beats the fixed table (his own choice wins)', () => {
  const db = freshDb('vw-dict');
  rows(db, [['4', 'फ़ोर']], 'owner', 'zonos');
  assert.equal(resolveUnits(db, [unit('u01', '4')], 'zonos').units[0].tokens[0].dev, 'फ़ोर');
});

test('a word with two readings is flagged, not guessed', () => {
  const db = freshDb('vw-dict');
  rows(db, [['saath', 'साथ', 2], ['hai', 'है']]);
  const out = resolveUnits(db, [unit('u01', 'saath hai saath')], 'zonos');
  assert.equal(out.units[0].tokens[0].dev, 'साथ', 'filled from the row');
  assert.deepEqual(out.report.twoReadings, [{ key: 'saath', word: 'saath' }], 'listed once');
});

test('punctuation survives into spokenText', () => {
  const db = freshDb('vw-dict');
  rows(db, [['kya', 'क्या'], ['hai', 'है']]);
  const tokens = resolveUnits(db, [unit('u01', 'kya hai?')], 'zonos').units[0].tokens;
  assert.ok(spokenText(tokens).endsWith('?'));
  const full = resolveUnits(db, [unit('u01', 'kya hai.')], 'zonos').units[0].tokens;
  assert.ok(spokenText(full).endsWith('।'));
});

test('saveWords: seed and ai rows never overwrite, owner rows do; bad rows are refused whole', () => {
  const db = freshDb('vw-dict');
  rows(db, [['apk', 'ए पी के']], 'seed');
  rows(db, [['apk', 'एपीके']], 'ai');
  assert.equal(lookupWords(db, ['apk'], 'zonos').get('apk').dev, 'ए पी के', 'the seed row stands');
  rows(db, [['apk', 'एपीके']], 'owner', 'any');
  assert.equal(lookupWords(db, ['apk'], 'zonos').get('apk').dev, 'एपीके');
  assert.equal(db.get("SELECT source, status FROM voice_words WHERE rom_key = 'apk'").status, 'confirmed');
  assert.throws(() => rows(db, [['good', 'गुड'], ['bad', '中']], 'owner'), /cannot be used/);
  assert.equal(db.get("SELECT rom_key FROM voice_words WHERE rom_key = 'good'"), null, 'nothing of a refused batch is kept');
  assert.throws(() => rows(db, [['', 'गुड']], 'owner'), /no word/i);
  assert.throws(() => rows(db, [['x', '  ']], 'owner'), /empty/i);
});

test('ai rows are proposed; seed and owner rows are confirmed', () => {
  const db = freshDb('vw-dict');
  rows(db, [['a1', 'ए']], 'ai');
  rows(db, [['a2', 'ए']], 'seed');
  rows(db, [['a3', 'ए']], 'owner');
  const st = (k) => db.get('SELECT status, source FROM voice_words WHERE rom_key = ?', k);
  assert.deepEqual([st('a1').status, st('a2').status, st('a3').status], ['proposed', 'confirmed', 'confirmed']);
});

test('offline: a covered script makes tokens with fetch removed', () => {
  const db = freshDb('vw-dict');
  rows(db, [['hai', 'है']]);
  const real = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('the network was used'); };
  try {
    assert.equal(resolveUnits(db, [unit('u01', 'hai 8')], 'zonos').unknown.length, 0);
  } finally {
    globalThis.fetch = real;
  }
});

test('symbols that change what is said stay on the word, so they are asked and never dropped', () => {
  const db = freshDb('vw-dict');
  rows(db, [['hai', 'है']]);
  const out = resolveUnits(db, [unit('u01', '100% hai & $5 hai')], 'zonos');
  assert.deepEqual(out.unknown.map((w) => w.key), ['100%', '&', '$5']);
  assert.equal(wordKey('(100%),'), '100%');
});

test('a very long run of marks is cheap to take apart and refused as a word to save', () => {
  const db = freshDb('vw-dict');
  const long = `${'!'.repeat(200_000)}a`;
  const t0 = Date.now();
  assert.equal(wordKey(long), 'a');
  assert.ok(Date.now() - t0 < 500, 'linear, not quadratic');
  assert.throws(() => rows(db, [[long, 'ए']], 'owner'), /too long/);
  assert.throws(() => rows(db, [['two words', 'ए']], 'owner'), /one word at a time/);
});

test('saving his spelling again keeps the two-readings flag of the word', () => {
  const db = freshDb('vw-dict');
  rows(db, [['saath', 'साथ', 2]], 'seed');
  rows(db, [['saath', 'साठ']], 'owner');
  const row = db.get("SELECT dev, readings FROM voice_words WHERE rom_key = 'saath'");
  assert.deepEqual({ ...row }, { dev: 'साठ', readings: 2 });
});
