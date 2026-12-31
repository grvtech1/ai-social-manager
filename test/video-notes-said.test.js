// The sentence said at a second of a finished video (src/content/video-notes-said.js): from timed caption words, else the caption
// file, else the script's point that plays then (by measured scene times, or an estimate by words). Made-up sentences only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sentenceAt } from '../src/content/video-notes-said.js';

const word = (text, start) => ({ text, start });
const TIMED = [
  { start: 0, end: 3, words: [word('Open', 0.1), word('the', 0.6), word('page.', 1.1), word('Press', 1.8), word('the', 2.2)] },
  { start: 3, end: 6, words: [word('blue', 3.0), word('button.', 3.8), word('Done', 5.2)] },
];
const CUES = [
  { start: 0, end: 2, text: 'Open the page.' },
  { start: 2, end: 4, text: 'Press the <i>blue</i>' },
  { start: 4, end: 6, text: 'button. Then wait' },
];
const PKG = { scenes: [
  { id: 's1', narration: 'Open the settings page. Press the blue button.' },
  { id: 's2', narration: 'Type a name. Then press save.' },
] };

test('timed words: the sentence that holds the second, also when it runs over two caption lines', () => {
  assert.deepEqual(sentenceAt({ timed: TIMED, second: 0.7 }), { said: 'Open the page.', how: 'captions' });
  assert.deepEqual(sentenceAt({ timed: TIMED, second: 3.5 }), { said: 'Press the blue button.', how: 'captions' });
});

test('a second in a pause gives the sentence just said; before the first word it gives the first one', () => {
  assert.equal(sentenceAt({ timed: TIMED, second: 4.9 }).said, 'Press the blue button.');
  assert.equal(sentenceAt({ timed: TIMED, second: 0 }).said, 'Open the page.');
  assert.equal(sentenceAt({ timed: TIMED, second: 5.9 }).said, 'Done');
});

test('long after the last word nothing is said: not the sentence of long ago, and never one from the script', () => {
  const none = { said: null, how: null };
  assert.equal(sentenceAt({ timed: TIMED, second: 7.9 }).said, 'Done', 'just after it, it is still about that sentence');
  assert.deepEqual(sentenceAt({ timed: TIMED, second: 8.2 }), none);
  assert.deepEqual(sentenceAt({ cues: CUES, second: 20, pkg: PKG, timings: { scenes: [{ sceneId: 's1', start: 0, end: 8 }, { sceneId: 's2', start: 8, end: 24 }] }, duration: 24 }), none);
  const later = [...TIMED, { start: 20, end: 22, words: [word('Again.', 20.2)] }];
  assert.deepEqual(sentenceAt({ timed: later, second: 14 }), none, 'a long silence in the middle too');
  assert.equal(sentenceAt({ timed: later, second: 20.3 }).said, 'Again.');
});

test('a caption file: the words of a line share its time; tags are not read as words', () => {
  assert.deepEqual(sentenceAt({ cues: CUES, second: 3 }), { said: 'Press the blue button.', how: 'captions' });
  assert.equal(sentenceAt({ cues: CUES, second: 5.5 }).said, 'Then wait');
});

test('captions with no full stop still end a sentence at a pause and where the next point starts', () => {
  const cues = [{ start: 0, end: 2, text: 'open the page' }, { start: 3, end: 5, text: 'press the button' }, { start: 5, end: 7, text: 'now type' }];
  assert.equal(sentenceAt({ cues, second: 1 }).said, 'open the page', 'a pause of a second ends it');
  assert.equal(sentenceAt({ cues, timings: { scenes: [{ sceneId: 's1', start: 0, end: 5 }, { sceneId: 's2', start: 5, end: 7 }] }, second: 4 }).said, 'press the button', 'the next point ends it');
});

test('a very long run of words is cut to the words around the second', () => {
  const cues = [{ start: 0, end: 200, text: Array.from({ length: 200 }, (_, i) => `w${i}`).join(' ') }];
  const { said } = sentenceAt({ cues, second: 100 });
  assert.ok(said.startsWith('…') && said.endsWith('…'), said);
  assert.ok(said.includes('w100'));
  assert.ok(said.split(' ').length <= 42, `${said.split(' ').length} words`);
});

test('no captions, measured scene times: the sentence of that point by its share of the words', () => {
  const timings = { scenes: [{ sceneId: 's1', start: 0, end: 9 }, { sceneId: 's2', start: 9, end: 15 }], timingMethod: 'measured_per_scene_audio' };
  assert.deepEqual(sentenceAt({ pkg: PKG, timings, second: 1 }), { said: 'Open the settings page.', how: 'script' });
  assert.deepEqual(sentenceAt({ pkg: PKG, timings, second: 8 }), { said: 'Press the blue button.', how: 'script' });
  assert.deepEqual(sentenceAt({ pkg: PKG, timings, second: 14 }), { said: 'Then press save.', how: 'script' });
});

test('scene times that were themselves estimated, or no scene times at all, say "estimated"', () => {
  const timings = { scenes: [{ sceneId: 's1', start: 0, end: 9 }, { sceneId: 's2', start: 9, end: 15 }], timingMethod: 'estimated_from_word_count' };
  assert.equal(sentenceAt({ pkg: PKG, timings, second: 1 }).how, 'estimated');
  assert.deepEqual(sentenceAt({ pkg: PKG, timings: { scenes: [] }, duration: 8, second: 7.5 }), { said: 'Then press save.', how: 'estimated' });
});

test('nothing to go by gives no sentence: never an invented one', () => {
  const none = { said: null, how: null };
  assert.deepEqual(sentenceAt({ second: 3 }), none);
  assert.deepEqual(sentenceAt({ pkg: PKG, duration: 600, second: 3 }), none, 'this script cannot fill ten minutes');
  assert.deepEqual(sentenceAt({ timed: [{ start: 0, end: 1, words: [] }], cues: [], pkg: { scenes: [] }, second: 0 }), none);
});

test('a second long before anything is said has no sentence: never one from later in the video', () => {
  const late = [{ start: 8, end: 10, words: [word('Hello', 8), word('there.', 8.5)] }];
  assert.deepEqual(sentenceAt({ timed: late, pkg: PKG, duration: 20, second: 2 }), { said: null, how: null });
  assert.deepEqual(sentenceAt({ timed: late, second: 7.5 }), { said: 'Hello there.', how: 'captions' }); // about to be said
});
