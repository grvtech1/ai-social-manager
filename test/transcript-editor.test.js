// Tests for the pure helper exported from studio-transcript.js: withEditedWords(transcript, edits).
// No browser/DOM needed — the helper is a pure function that merges edited text into a transcript
// while preserving original timings and structure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withEditedWords } from '../public/js/views/studio-transcript.js';

// Sample transcript with three words
const BASE_TRANSCRIPT = {
  source: 'asr-test',
  method: 'asr',
  words: [
    { text: 'hello', start: 0.0, end: 0.5 },
    { text: 'wrold',  start: 0.6, end: 1.0 },  // typo
    { text: 'today',  start: 1.1, end: 1.6 },
  ],
};

test('withEditedWords: corrects a typo and leaves the rest unchanged', () => {
  const result = withEditedWords(BASE_TRANSCRIPT, { 1: 'world' });
  // text of index 1 is corrected
  assert.equal(result.words[1].text, 'world');
  // times are untouched
  assert.equal(result.words[1].start, 0.6);
  assert.equal(result.words[1].end, 1.0);
  // unedited words unchanged
  assert.equal(result.words[0].text, 'hello');
  assert.equal(result.words[2].text, 'today');
});

test('withEditedWords: does not mutate the original transcript', () => {
  const original = JSON.parse(JSON.stringify(BASE_TRANSCRIPT));
  withEditedWords(BASE_TRANSCRIPT, { 1: 'world' });
  // The original must be unchanged (immutability rule)
  assert.deepEqual(BASE_TRANSCRIPT.words[1].text, original.words[1].text);
});

test('withEditedWords: empty edits map returns a copy with all words intact', () => {
  const result = withEditedWords(BASE_TRANSCRIPT, {});
  assert.deepEqual(result.words.map((w) => w.text), ['hello', 'wrold', 'today']);
  // Should still be a new object (not the same reference)
  assert.notEqual(result, BASE_TRANSCRIPT);
});

test('withEditedWords: multiple edits applied at once', () => {
  const result = withEditedWords(BASE_TRANSCRIPT, { 0: 'hi', 1: 'world' });
  assert.equal(result.words[0].text, 'hi');
  assert.equal(result.words[1].text, 'world');
  assert.equal(result.words[2].text, 'today');
});

test('withEditedWords: preserves source, method, and other top-level fields', () => {
  const result = withEditedWords(BASE_TRANSCRIPT, { 1: 'world' });
  assert.equal(result.source, 'asr-test');
  assert.equal(result.method, 'asr');
});

test('withEditedWords: out-of-range index is silently ignored (no crash)', () => {
  // Index 99 does not exist — must not throw
  const result = withEditedWords(BASE_TRANSCRIPT, { 99: 'ghost' });
  assert.equal(result.words.length, 3, 'word count unchanged');
});

test('withEditedWords: edit with empty string trims to the existing text (no empty text injected)', () => {
  // An empty edit is a no-op: the original text is kept so the transcript stays valid
  const result = withEditedWords(BASE_TRANSCRIPT, { 0: '' });
  assert.equal(result.words[0].text, 'hello', 'empty edit is ignored, original text kept');
});

test('withEditedWords: preserves est flag on unedited words', () => {
  const t = {
    source: 's',
    words: [
      { text: 'a', start: 0, end: 0.5, est: true },
      { text: 'b', start: 0.6, end: 1.0 },
    ],
  };
  const result = withEditedWords(t, { 1: 'bb' });
  assert.equal(result.words[0].est, true, 'est flag preserved on unedited word');
  assert.equal(result.words[1].text, 'bb');
  assert.equal(result.words[1].est, undefined, 'no est on non-estimated edited word');
});
