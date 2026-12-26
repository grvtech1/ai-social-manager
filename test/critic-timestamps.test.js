// Tests for extractTimestamps: the function that finds times like "22.70 s" or "22.70 s to 23.10 s"
// in critic/QC detail strings so the review player can show clickable seek chips.
import test from 'node:test';
import assert from 'node:assert/strict';

import { extractTimestamps } from '../src/critic/timestamps.js';

test('extractTimestamps: empty string returns []', () => {
  assert.deepEqual(extractTimestamps(''), []);
});

test('extractTimestamps: null / undefined returns []', () => {
  assert.deepEqual(extractTimestamps(null), []);
  assert.deepEqual(extractTimestamps(undefined), []);
});

test('extractTimestamps: plain time "22.70 s" found in a detail string', () => {
  // critic/index.js transitionsCheck: "An empty frame right after a cut: at 22.70 s"
  const result = extractTimestamps('An empty frame right after a cut: at 22.70 s.');
  assert.equal(result.length, 1);
  assert.equal(result[0].t, 22.70);
  assert.equal(result[0].label, '22.70 s');
});

test('extractTimestamps: range "X s to Y s" yields two chips, one for each end', () => {
  // critic/index.js transitionsCheck: "Two pictures see-through at once (a double exposure): 22.70 s to 23.10 s"
  const result = extractTimestamps('Two pictures see-through at once (a double exposure): 22.70 s to 23.10 s');
  assert.equal(result.length, 2);
  assert.equal(result[0].t, 22.70);
  assert.equal(result[1].t, 23.10);
});

test('extractTimestamps: "at X s" pattern used by brollCheck and storyCheck', () => {
  // critic/index.js brollCheck: "point 1, 32 px at 15.40 s"
  const result = extractTimestamps('A white band beside the page: point 1, 32 px at 15.40 s');
  assert.equal(result.length, 1);
  assert.equal(result[0].t, 15.40);
  assert.equal(result[0].label, '15.40 s');
});

test('extractTimestamps: wordEndsCheck "runs right up to the cut at X s (Y ms)"', () => {
  // critic/index.js wordEndsCheck: "runs right up to the cut at 22.70 s (300 ms)"
  const result = extractTimestamps('Speech runs right up to the cut at 22.70 s (300 ms)');
  assert.equal(result.length, 1);
  assert.equal(result[0].t, 22.70);
});

test('extractTimestamps: multiple times across a detail string, sorted ascending', () => {
  const result = extractTimestamps('Issues at 5.30 s and 12.00 s; also 2.10 s');
  assert.equal(result.length, 3);
  assert.equal(result[0].t, 2.10);
  assert.equal(result[1].t, 5.30);
  assert.equal(result[2].t, 12.00);
});

test('extractTimestamps: duplicate times appear only once', () => {
  // Same time mentioned twice in one detail string
  const result = extractTimestamps('At 5.30 s the frame is empty; the empty frame is at 5.30 s');
  assert.equal(result.length, 1);
  assert.equal(result[0].t, 5.30);
});

test('extractTimestamps: text with no times returns []', () => {
  assert.deepEqual(extractTimestamps('Everything passed. No issues found.'), []);
});

test('extractTimestamps: storyCheck "s1 at 22.70 s (30% speech)"', () => {
  // critic/index.js storyCheck: "s1 at 22.70 s (30% speech)"
  const result = extractTimestamps('Little of your voice where these lines should be: s1 at 22.70 s (30% speech)');
  assert.equal(result.length, 1);
  assert.equal(result[0].t, 22.70);
});
