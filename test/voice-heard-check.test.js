// W0.3 step 6: the heard-text check (scripts/voice-heard-lib.mjs) with made-up speech-to-text output. No model, no voice, no network.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/voice-heard-check.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths } from '../src/config.js';
import { ALIASES, editDistance, heardCheck, heardWords, normaliseSpelling, pickEngine, workerText } from '../scripts/voice-heard-lib.mjs';

const fake = (heardByFile) => async (file) => heardByFile[file];

test('normalise: marks, the dot below a letter, case and spacing do not count', () => {
  assert.equal(normaliseSpelling('  क्या   है?। '), 'क्या है');
  assert.equal(normaliseSpelling('ग़लत'), normaliseSpelling('गलत'), 'with and without the dot');
  assert.equal(normaliseSpelling('ख़ुद'), 'खुद');
  assert.equal(normaliseSpelling('Hello, World!'), 'hello world');
  assert.deepEqual(heardWords('gpt-4o hai'), ['gpt', '4o', 'hai']);
});

test('alias list: a Latin word and its Hindi-letters spellings are one word', () => {
  assert.deepEqual(heardWords('AI है'), ['ai', 'है']);
  assert.deepEqual(heardWords('एआई है'), ['ai', 'है']);
  assert.deepEqual(heardWords('ए आई है'), ['ai', 'है']);
  assert.deepEqual(heardWords('ए आई ए आई'), ['ai', 'ai'], 'two side by side');
  assert.deepEqual(heardWords('apk है', [...ALIASES, ['apk', 'एपीके']]), ['apk', 'है']);
  assert.deepEqual(heardWords('एपीके है', [...ALIASES, ['apk', 'एपीके']]), ['apk', 'है']);
});

test('edit distance counts a swap, a missing word and an extra word as one each', () => {
  assert.equal(editDistance(['a', 'b', 'c'], ['a', 'b', 'c']), 0);
  assert.equal(editDistance(['a', 'b', 'c'], ['a', 'x', 'c']), 1);
  assert.equal(editDistance(['a', 'b', 'c'], ['a', 'c']), 1);
  assert.equal(editDistance(['a', 'b'], ['a', 'b', 'c']), 1);
  assert.equal(editDistance([], ['a', 'b']), 2);
});

test('word error: the share of spoken words heard wrong, over all lines; at or under 5% passes', async () => {
  const lines = ['क्या है यह', 'AI नहीं है', 'एक दो तीन चार पाँच छह सात आठ नौ दस'];
  const heard = { 'l1.wav': 'क्या है यह।', 'l2.wav': 'एआई नहीं है', 'l3.wav': 'एक दो तीन चार पाँच छह सात आठ नौ दस' };
  const ok = await heardCheck({ files: Object.keys(heard), lines, transcribe: fake(heard) });
  assert.deepEqual({ words: ok.words, errors: ok.errors, wer: ok.wer, pass: ok.pass }, { words: 16, errors: 0, wer: 0, pass: true });
  const twenty = Array.from({ length: 20 }, (_, i) => `w${i}`);
  const one = await heardCheck({ files: ['a.wav'], lines: [twenty.join(' ')], transcribe: fake({ 'a.wav': [...twenty.slice(0, 19), 'other'].join(' ') }) });
  assert.deepEqual({ errors: one.errors, wer: one.wer, pass: one.pass }, { errors: 1, wer: 5, pass: true }, 'exactly 5% passes');
  const two = await heardCheck({ files: ['a.wav'], lines: [twenty.join(' ')], transcribe: fake({ 'a.wav': [...twenty.slice(0, 18), 'x', 'y'].join(' ') }) });
  assert.deepEqual({ errors: two.errors, wer: two.wer, pass: two.pass }, { errors: 2, wer: 10, pass: false });
  assert.deepEqual(two.perLine, [{ words: 20, errors: 2 }]);
});

test('word error: a mismatch of made lines and spoken lines, or nothing made, is an error, not a score', async () => {
  await assert.rejects(heardCheck({ files: ['a.wav', 'b.wav'], lines: ['x'], transcribe: fake({}) }), /must match one to one/);
  await assert.rejects(heardCheck({ files: [], lines: [], transcribe: fake({}) }), /no made lines/);
  const silent = await heardCheck({ files: ['a.wav'], lines: ['क्या है'], transcribe: fake({ 'a.wav': '' }) });
  assert.equal(silent.wer, 100, 'a line heard as nothing is all wrong');
  assert.equal(silent.pass, false);
});

test('engine: offline faster-whisper first; the app whisper only when its model is already there; else none (no download)', () => {
  assert.equal(pickEngine({ fasterReady: true, whisperReady: true }), 'faster-whisper');
  assert.equal(pickEngine({ fasterReady: false, whisperReady: true }), 'whisper');
  assert.equal(pickEngine({ fasterReady: false, whisperReady: false }), null);
});

test('the command stops with a plain message when no offline speech model is ready, and downloads nothing', () => {
  const dir = path.join(paths.data, `heard-${process.pid}`);
  fs.mkdirSync(path.join(dir, 'wavs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'wavs', 'line01.wav'), 'x');
  fs.writeFileSync(path.join(dir, 'lines.txt'), 'क्या है\n');
  const bin = fileURLToPath(new URL('../scripts/voice-heard-check.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', bin, ...args], { encoding: 'utf8', env: { ...process.env, ASM_DATA_DIR: dir, ASM_NO_MODEL_DOWNLOADS: '1' } });
  const none = run('--wavs', path.join(dir, 'wavs'), '--lines', path.join(dir, 'lines.txt'));
  assert.equal(none.status, 1);
  assert.match(none.stderr, /No offline speech model is ready/);
  assert.equal(fs.existsSync(path.join(dir, 'models')), false, 'no model folder was made');
  const lost = run('--wavs', path.join(dir, 'absent'), '--lines', path.join(dir, 'lines.txt'));
  assert.equal(lost.status, 1);
  assert.match(lost.stderr, /Name the made lines/);
});

// 14 Dec: the heard check reads the words only. The caption cleaner (checkedWhisperResult) refuses a line whose fast words
// come back with zero-length times (9 of 16 on one ZONOS line), but the word error needs the text, not the times.
test('workerText: the heard text is read from the worker answer, whatever its word times', () => {
  const answer = { text: ' क्या है ', words: [{ text: 'क्या', start: 1, end: 1 }, { text: 'है', start: 1, end: 1 }], seconds: 2 };
  assert.equal(workerText(JSON.stringify(answer)), 'क्या है');
  assert.throws(() => workerText('not json'), /did not answer/);
  assert.throws(() => workerText(JSON.stringify({ words: [] })), /did not answer/);
  assert.throws(() => workerText(JSON.stringify({ text: 'x\uFFFDy' })), /broken letters/);
});
