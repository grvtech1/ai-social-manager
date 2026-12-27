// Which frames of the finished video a picture over his words covers (src/media/over-draw.js overRuns): exactly those of the
// chosen words that are left after cuts and speed. Pure: made-up cut geometry, no file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { overRuns, quietUnder } from '../src/media/over-draw.js';

/** Parts of a clip in the order of the video: [take, in, out, speed?]; the words fill each part but `lead` and `tail` s at its ends. */
function clip(parts, { lead = 0, tail = 0 } = {}) {
  let f0 = 0;
  const segments = parts.map(([takeId, from, to, speed]) => {
    const frames = Math.round(((to - from) * 30) / (speed ?? 1));
    const part = { takeId, in: from, out: to, wordsIn: from + lead, wordsOut: to - tail, f0, f1: f0 + frames, frames, ...(speed ? { speed } : {}) };
    f0 += frames;
    return part;
  });
  return { segments, speed: 1, shifts: { tk_a: 0, tk_b: 0 } };
}
const insert = (from, to, takeId = 'tk_a', fromWord = 1) => ({ takeId, fromWord, toWord: fromWord + 1, from, to, look: 'file' });
const frames = (made) => made.runs.map((r) => [r.from, r.to, r.skip]);

test('a cut before the words: the picture moves up with them', () => {
  assert.deepEqual(frames(overRuns(clip([['tk_a', 0, 4], ['tk_a', 10, 16]]), [insert(11, 13)])), [[150, 210, 0]]);
});

test('a cut inside the words: one picture without a gap, and the clip goes on over the cut', () => {
  assert.deepEqual(frames(overRuns(clip([['tk_a', 0, 4], ['tk_a', 10, 16]]), [insert(3, 11)])), [[90, 150, 0]]);
});

test('the whole sentence is gone: nothing is drawn, and it is said', () => {
  const gone = insert(5, 8);
  assert.deepEqual(overRuns(clip([['tk_a', 0, 4], ['tk_a', 10, 16]]), [gone]), { runs: [], left: [{ insert: gone, why: 'all-cut' }] });
});

test('a faster part: as long as the words are in the video, not as long as he took to say them', () => {
  assert.deepEqual(frames(overRuns(clip([['tk_a', 0, 4], ['tk_a', 10, 16, 2]]), [insert(11, 13)])), [[135, 165, 0]]);
});

test('two takes: each picture over the words of its own take, where that take is in the video', () => {
  const made = overRuns(clip([['tk_b', 2, 6], ['tk_a', 0, 4]]), [insert(1, 2, 'tk_a'), insert(3, 5, 'tk_b')]);
  assert.deepEqual(frames(made), [[150, 180, 0], [30, 90, 0]]);
  assert.deepEqual(made.runs.map((r) => r.insert.takeId), ['tk_a', 'tk_b']);
});

test('another part between the words (their second half was moved): shown twice, and the clip goes on where it stopped', () => {
  assert.deepEqual(frames(overRuns(clip([['tk_a', 0, 4], ['tk_b', 0, 2], ['tk_a', 4, 8]]), [insert(3, 5)])), [[90, 120, 0], [180, 210, 30]]);
});

test('a clip without its cuts: nothing is guessed', () => {
  const one = insert(1, 2);
  assert.deepEqual(overRuns(null, [one]), { runs: [], left: [{ insert: one, why: 'no-geometry' }] });
});

test('where another picture already stands: only the frames outside it, the clip as far as it would be there', () => {
  const geometry = clip([['tk_a', 0, 10]]);
  assert.deepEqual(frames(overRuns(geometry, [insert(0.5, 3)], [[0, 30]])), [[30, 90, 15]], 'the opening second stays with him');
  assert.deepEqual(frames(overRuns(geometry, [insert(2, 6)], [[90, 120]])), [[60, 90, 0], [120, 180, 60]]);
  const all = insert(2, 3);
  assert.deepEqual(overRuns(geometry, [all], [[45, 120]]), { runs: [], left: [{ insert: all, why: 'covered' }] });
});

test('at a cut the picture arrives and leaves with it: no flash of him in the cut\'s own pause', () => {
  // the words of the second part start 2 frames after the cut and end 6 frames before the next one
  const geometry = clip([['tk_a', 0, 4], ['tk_a', 10, 14], ['tk_a', 20, 24]], { lead: 2 / 30, tail: 6 / 30 });
  assert.deepEqual(frames(overRuns(geometry, [insert(10 + 2 / 30, 14 - 6 / 30)])), [[120, 240, 0]]);
  assert.deepEqual(frames(overRuns(geometry, [insert(10.5, 13)])), [[135, 210, 0]], 'words in the middle: exactly those');
  assert.deepEqual(frames(overRuns(geometry, [insert(10 + 2 / 30, 13)])), [[120, 210, 0]]);
  // a long pause he left in is not taken: the words are what he chose
  assert.deepEqual(frames(overRuns(clip([['tk_a', 0, 4], ['tk_a', 10, 14]], { lead: 0.5 }), [insert(10.5, 12)])), [[135, 180, 0]]);
  // another word stands between the chosen ones and the cut: it stays with him
  assert.deepEqual(frames(overRuns(geometry, [insert(10 + 5 / 30, 13)])), [[125, 210, 0]]);
});

test('sounds of what the picture hides are not heard', () => {
  assert.deepEqual(quietUnder([1, 2, 2.5, 3, 4], [[2, 3]]), [1, 3, 4]);
  const all = [1, 2];
  assert.equal(quietUnder(all, []), all, 'nothing over his words: the same list');
});
