// A transcript saved with a recording (e.g. from a larger Whisper run, romanised Hinglish) times
// the scenes and captions instead of the on-PC model, which cannot follow Hinglish.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, savedTranscript } from '../src/media/transcript.js';
import { timeFromHeard } from '../src/media/timing.js';

const words = [
  { text: 'Kya', start: 0.1, end: 0.3 }, { text: 'tum', start: 0.3, end: 0.5 }, { text: 'bhi', start: 0.5, end: 0.7 },
  { text: 'thak', start: 0.7, end: 1.0 }, { text: 'gaye', start: 1.0, end: 1.3 }, { text: 'ho?', start: 1.3, end: 1.6 },
  { text: 'Iska', start: 2.4, end: 2.7 }, { text: 'hal', start: 2.7, end: 2.9 }, { text: 'simple', start: 2.9, end: 3.3 }, { text: 'hai.', start: 3.3, end: 3.6 },
];

test('a saved transcript is checked: words in order, inside the recording, plain text', () => {
  const ok = parseTranscript({ source: 'Whisper large-v3 (Kaggle), romanised', words }, { duration: 4 });
  assert.equal(ok.words.length, 10);
  assert.throws(() => parseTranscript({ source: 'x', words: [] }, { duration: 4 }), /at least one word/);
  assert.throws(() => parseTranscript({ source: 'x', words: [{ text: 'a', start: 1, end: 0.5 }] }, { duration: 4 }), /ends before it starts/);
  assert.throws(() => parseTranscript({ source: 'x', words: [{ text: 'a', start: 1, end: 1.2 }, { text: 'b', start: 0.5, end: 0.7 }] }, { duration: 4 }), /in order/);
  assert.throws(() => parseTranscript({ source: 'x', words: [{ text: 'a', start: 1, end: 9 }] }, { duration: 4 }), /past the end/);
  assert.throws(() => parseTranscript({ source: 'x', words: [{ text: '<b>a</b>', start: 1, end: 1.2 }] }, { duration: 4 }), /plain/);
});

test('a recording with a saved transcript is heard from it; one without has none', () => {
  const asset = { meta_json: JSON.stringify({ markers: [2], transcript: { source: 'test', words } }) };
  const heard = savedTranscript(asset);
  assert.equal(heard.words.length, 10);
  assert.equal(heard.text, words.map((w) => w.text).join(' '));
  assert.equal(savedTranscript({ meta_json: '{}' }), null);
  assert.equal(savedTranscript({ meta_json: 'not json' }), null);
  assert.equal(savedTranscript({ meta_json: JSON.stringify({ transcript: { source: 'x', words: [{ text: 'a', start: 2, end: 1 }] } }) }), null, 'a broken transcript is ignored, never trusted');
});

test('scenes and caption words follow the saved transcript', () => {
  const scenes = [{ narration: 'Kya tum bhi thak gaye ho?' }, { narration: 'Iska hal simple hai.' }];
  const heard = savedTranscript({ meta_json: JSON.stringify({ transcript: { source: 'test', words } }) });
  const timing = timeFromHeard({ heard, total: 4, scenes });
  assert.equal(timing.method, 'whisper_aligned');
  assert.equal(timing.coverage, 1);
  assert.ok(Math.abs(timing.durations[0] - 2) < 0.5, `the first scene ends at the pause (${timing.durations[0]})`);
  assert.equal(timing.words[1][0].text, 'Iska');
});
