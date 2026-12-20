// B1 / S1: where an editor insert (a card over his words) lands in the joined clip, as whole output frames.
// One pure rule for the master and the section (src/edit/insert-spans.js); plan section 2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { insertSpans } from '../src/edit/insert-spans.js';
import { timelineMap } from '../src/edit/timeline-map.js';

const deepFreeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };
// A part of a take, file clock in seconds, on 30 fps frames. `frames` is what the join makes (round((f1 - f0) / rate)).
const seg = (takeId, a, b, extra = {}) => ({ takeId, in: a, out: b, wordsIn: a, wordsOut: b, f0: Math.round(a * 30), f1: Math.round(b * 30), frames: Math.round((b - a) * 30), ...extra });
const ins = (takeId, from, to, fromWord = 0) => ({ takeId, fromWord, toWord: fromWord + 2, from, to, look: 'text', by: 'owner', text: 'Card' });
const at = (r, k = 0) => [r[k].startFrame, r[k].endFrame];

test('plain: one part at the pace 1, the insert is the half-open frames of its words', () => {
  const geo = deepFreeze({ segments: [seg('a', 0, 10)], speed: 1, shifts: { a: 0 } });
  const r = insertSpans(geo, deepFreeze([ins('a', 2, 3)]));
  assert.equal(r.length, 1);
  assert.deepEqual(r[0], { key: 'a:0', startFrame: 60, endFrame: 90 });
});

test('clock: the take shift moves the transcript times onto the file clock, one rounding rule (floor start, ceil end)', () => {
  const geo = deepFreeze({ segments: [seg('b', 0, 10)], speed: 1, shifts: { b: 0.12 } });
  const [s] = insertSpans(geo, [ins('b', 2, 3)]);
  assert.deepEqual([s.startFrame, s.endFrame], [63, 94], '63.6 floors to 63, 93.6 ceils to 94');
  const [noShift] = insertSpans({ ...geo, shifts: {} }, [ins('b', 2, 3)]);
  assert.deepEqual([noShift.startFrame, noShift.endFrame], [60, 90], 'a take with no shift entry is on the file clock');
});

test('rounding: a time that is a whole frame up to float noise does not slide a frame', () => {
  const geo = { segments: [seg('a', 0, 10)], speed: 1, shifts: { a: 0 } };
  const [s] = insertSpans(geo, [ins('a', 4.1, 5.1)]); // 4.1 * 30 = 122.99999999999999
  assert.deepEqual([s.startFrame, s.endFrame], [123, 153]);
});

test('trim: words cut before the anchor pull it earlier by the removed time; its length stays', () => {
  const geo = deepFreeze({ segments: [seg('a', 0, 2), seg('a', 3, 10)], speed: 1, shifts: { a: 0 } });
  const [s] = insertSpans(geo, [ins('a', 4, 5)]);
  assert.deepEqual([s.startFrame, s.endFrame], [90, 120]);
  assert.equal(s.endFrame - s.startFrame, 30);
});

test('trim: an insert whose first words were cut starts at the first kept piece, never at its old start', () => {
  const geo = { segments: [seg('a', 0, 2), seg('a', 3, 10)], speed: 1, shifts: { a: 0 } };
  const r = insertSpans(geo, [ins('a', 2, 4)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [60, 90], 'the kept part is take 3-4 s, which is output 2-3 s');
});

test('trim: a cut in the middle of the insert leaves ONE span (the two pieces sit side by side)', () => {
  const geo = { segments: [seg('a', 0, 2), seg('a', 3, 10)], speed: 1, shifts: { a: 0 } };
  const r = insertSpans(geo, [ins('a', 1.5, 3.5)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [45, 75]);
});

test('rate: the pace divides the anchor, never changes where its words are', () => {
  const geo = { segments: [seg('a', 0, 10, { frames: 286 })], speed: 1.05, shifts: { a: 0 } };
  const [s] = insertSpans(geo, [ins('a', 3, 6)]);
  assert.deepEqual([s.startFrame, s.endFrame], [85, 172], '85.71 floors to 85, 171.43 ceils to 172');
});

test('rate: a range speed REPLACES the pace; pace x range (compounding) would give about 69 frames, not 72', () => {
  const geo = { segments: [seg('a', 0, 3, { frames: 86 }), seg('a', 3, 10, { speed: 1.25, frames: 168 })], speed: 1.05, shifts: { a: 0 } };
  const [s] = insertSpans(geo, [ins('a', 4, 7)]);
  // part 1: 3 s at 1.05 = round(90/1.05) = 86 frames; the range part starts there and plays at 1.25
  assert.equal(s.endFrame - s.startFrame, 72);
  assert.equal(s.startFrame, 86 + 24);
});

test('seam split: an insert across a rate seam is one span; each piece has its own rate', () => {
  const geo = deepFreeze({ segments: [seg('a', 0, 3, { speed: 1 }), seg('a', 3, 6, { speed: 1.25, speedSeam: true, frames: 72 })], speed: 1.05, shifts: { a: 0 } });
  const r = insertSpans(geo, [ins('a', 2, 4)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [60, 90 + 24], 'first piece 60-90, second piece 90 to 90 + 30/1.25');
});

test('duplicate: only the part that is at the insert times is covered, a decoy with other times is not', () => {
  const geo = { segments: [seg('a', 1, 2), seg('a', 5, 6)], speed: 1, shifts: { a: 0 } };
  const r = insertSpans(geo, [ins('a', 5, 6)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [30, 60], 'the second part, never the first');
});

test('duplicate: the same take times played twice, not side by side, are drawn once per run (no first-match guess)', () => {
  const geo = { segments: [seg('a', 1, 4), seg('b', 0, 1), seg('a', 1, 4)], speed: 1, shifts: { a: 0, b: 0 } };
  const r = insertSpans(geo, [ins('a', 2, 3)]);
  assert.equal(r.length, 2);
  assert.deepEqual(at(r, 0), [30, 60]);
  assert.deepEqual(at(r, 1), [150, 180]);
});

test('non-adjacent pieces: another take between them is not bridged, one span per run, in output order', () => {
  const geo = deepFreeze({ segments: [seg('a', 0, 2), seg('b', 0, 1), seg('a', 2, 4)], speed: 1, shifts: { a: 0, b: 0 } });
  const r = insertSpans(geo, [ins('a', 1, 3)]);
  assert.equal(r.length, 2);
  assert.deepEqual(at(r, 0), [30, 60]);
  assert.deepEqual(at(r, 1), [90, 120]);
  assert.equal(r[0].key, r[1].key);
});

test('non-adjacent pieces: a one-frame part of another take between two pieces is not bridged either', () => {
  const geo = { segments: [seg('a', 0, 2), { takeId: 'b', in: 0, out: 1 / 30, wordsIn: 0, wordsOut: 1 / 30, f0: 0, f1: 1, frames: 1 }, seg('a', 2, 4)], speed: 1, shifts: {} };
  assert.equal(insertSpans(geo, [ins('a', 1, 3)]).length, 2);
});

test('adjacent pieces at a rate: the half-frame the parts round by still counts as next to each other', () => {
  const geo = { segments: [seg('a', 0, 2, { frames: 57 }), seg('a', 2.5, 5, { frames: 71 })], speed: 1.05, shifts: {} };
  const r = insertSpans(geo, [ins('a', 1, 4)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [Math.floor(30 / 1.05), 57 + Math.ceil(45 / 1.05)]);
});

test('reordered parts: spans follow the output order, not the take order', () => {
  const geo = { segments: [seg('a', 5, 6), seg('a', 1, 2)], speed: 1, shifts: {} };
  const r = insertSpans(geo, [ins('a', 1, 2, 4), ins('a', 5, 6, 0)]);
  assert.deepEqual(r.map((x) => [x.key, x.startFrame, x.endFrame]), [['a:4', 30, 60], ['a:0', 0, 30]]);
});

test('removed: a take that is gone, or an insert whose every word is cut, is dropped with a reason; the others still draw', () => {
  const geo = deepFreeze({ segments: [seg('a', 0, 2), seg('a', 4, 10)], speed: 1, shifts: { a: 0 } });
  const r = insertSpans(geo, [ins('a', 2.1, 3.9, 0), ins('gone', 1, 2, 5), ins('a', 5, 6, 10)]);
  assert.deepEqual(r[0], { key: 'a:0', dropped: 'no-piece' });
  assert.deepEqual(r[1], { key: 'gone:5', dropped: 'no-piece' });
  assert.deepEqual(r[2], { key: 'a:10', startFrame: 90, endFrame: 120 });
});

test('removed: an insert with at least one kept word is kept, drawn over what remains', () => {
  const geo = { segments: [seg('a', 0, 2.5), seg('a', 4, 10)], speed: 1, shifts: {} };
  const r = insertSpans(geo, [ins('a', 2, 5)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [60, 75 + 30], 'kept 2-2.5 s and 4-5 s sit side by side: 60 to 105');
});

test('first and last frame: the span starts at frame 0 and ends exactly on the clip total', () => {
  const geo = { segments: [seg('a', 0, 10)], speed: 1, shifts: { a: 0 } };
  const [first] = insertSpans(geo, [ins('a', 0, 1)]);
  const [last] = insertSpans(geo, [ins('a', 9, 10)]);
  assert.deepEqual([first.startFrame, first.endFrame], [0, 30]);
  assert.deepEqual([last.startFrame, last.endFrame], [270, 300]);
});

test('first and last frame: an end that rounds past the last frame is held to the clip total', () => {
  const geo = { segments: [{ takeId: 'a', in: 0, out: 34 / 30, wordsIn: 0, wordsOut: 34 / 30, f0: 0, f1: 34, frames: 32 }], speed: 1.05, shifts: {} };
  const [s] = insertSpans(geo, [ins('a', 0.2, 34 / 30)]);
  assert.equal(s.endFrame, 32, '34 / 1.05 = 32.38 ceils to 33, held to 32');
});

test('first and last frame: a take shift that moves the words past the part is held to the part (never before frame 0)', () => {
  const geo = { segments: [seg('a', 0, 10)], speed: 1, shifts: { a: -0.2 } };
  const [s] = insertSpans(geo, [ins('a', 0.1, 1.1)]);
  assert.equal(s.startFrame, 0);
  assert.equal(s.endFrame, 27);
});

test('section: a window part that starts inside a take part maps on the window clock (frame 0 = its first frame)', () => {
  const win = { segments: [{ takeId: 'a', in: 5, out: 8, wordsIn: 5, wordsOut: 8, f0: 150, f1: 240, frames: 72, speed: 1.25 }], speed: 1.05, shifts: { a: 0 } };
  const r = insertSpans(win, [ins('a', 4, 6), ins('a', 7, 9, 6)]);
  assert.deepEqual(at(r, 0), [0, 24], '5-6 s of the take at 1.25x: 30 / 1.25 = 24 frames from frame 0');
  assert.deepEqual(at(r, 1), [48, 72]);
});

test('no geometry: a clip made before cut geometry was stored skips every insert, with no time guessed', () => {
  const old = { segments: [{ takeId: 'a', in: 0, out: 10, frames: 300 }], speed: 1 };
  assert.deepEqual(insertSpans(old, [ins('a', 2, 3)]), [{ key: 'a:0', dropped: 'no-geometry' }]);
  assert.deepEqual(insertSpans(null, [ins('a', 2, 3), ins('a', 5, 6, 9)]).map((x) => x.dropped), ['no-geometry', 'no-geometry']);
  assert.deepEqual(insertSpans({ segments: [], speed: 1 }, [ins('a', 2, 3)]), [{ key: 'a:0', dropped: 'no-geometry' }]);
});

test('no inserts: an empty list; the inputs are never changed and the same input gives the same answer', () => {
  const geo = deepFreeze({ segments: [seg('a', 0, 10)], speed: 1, shifts: { a: 0 } });
  const list = deepFreeze([ins('a', 2, 3)]);
  assert.deepEqual(insertSpans(geo, []), []);
  assert.deepEqual(insertSpans(geo, undefined), []);
  assert.deepEqual(insertSpans(geo, list), insertSpans(geo, list));
});

test('padding: a fully cut insert that starts in the previous part\'s tail has no piece left (the tail is padding, not a kept word)', () => {
  const geo = { segments: [seg('a', 0, 2, { wordsOut: 1.9 }), seg('a', 2.5, 5, { wordsIn: 2.6 })], speed: 1, shifts: {} };
  assert.deepEqual(insertSpans(geo, [ins('a', 1.95, 2.3)]), [{ key: 'a:0', dropped: 'no-piece' }]);
});

test('padding: the same inside the next part\'s lead has no piece left', () => {
  const geo = { segments: [seg('a', 0, 2, { wordsOut: 1.9 }), seg('a', 2.5, 5, { wordsIn: 2.6 })], speed: 1, shifts: {} };
  assert.deepEqual(insertSpans(geo, [ins('a', 2.3, 2.55)]), [{ key: 'a:0', dropped: 'no-piece' }]);
  assert.deepEqual(insertSpans(geo, [ins('a', 1.95, 2.55)]), [{ key: 'a:0', dropped: 'no-piece' }], 'padding on both sides of the cut is still no piece');
});

test('padding: an interior cut word (two parts side by side, both with kept words) is still ONE run', () => {
  const geo = { segments: [seg('a', 0, 2, { wordsOut: 1.9 }), seg('a', 2.3, 5, { wordsIn: 2.4 })], speed: 1, shifts: {} };
  const r = insertSpans(geo, [ins('a', 1, 3)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [30, 60 + 21]);
});

test('padding: one kept word is enough, and the piece keeps its padded extent', () => {
  const geo = { segments: [seg('a', 0, 2, { wordsOut: 1.9 }), seg('a', 2.5, 5, { wordsIn: 2.6 })], speed: 1, shifts: {} };
  const r = insertSpans(geo, [ins('a', 1, 2.3)]);
  assert.equal(r.length, 1);
  assert.deepEqual(at(r), [30, 60]);
});

test('no geometry: a part without its kept-word core (or with an impossible one) skips every insert', () => {
  const bare = { takeId: 'a', in: 0, out: 10, f0: 0, f1: 300, frames: 300 };
  assert.deepEqual(insertSpans({ segments: [bare], speed: 1 }, [ins('a', 2, 3)]), [{ key: 'a:0', dropped: 'no-geometry' }]);
  assert.deepEqual(insertSpans({ segments: [{ ...bare, wordsIn: 1 }], speed: 1 }, [ins('a', 2, 3)]), [{ key: 'a:0', dropped: 'no-geometry' }]);
  assert.deepEqual(insertSpans({ segments: [seg('a', 0, 10, { wordsIn: 5, wordsOut: 4 })], speed: 1 }, [ins('a', 2, 3)]), [{ key: 'a:0', dropped: 'no-geometry' }]);
  assert.deepEqual(insertSpans({ segments: [seg('a', 1, 10, { wordsIn: 0.5 })], speed: 1 }, [ins('a', 2, 3)]), [{ key: 'a:0', dropped: 'no-geometry' }], 'wordsIn before the part starts');
  assert.deepEqual(insertSpans({ segments: [seg('a', 0, 10, { wordsOut: 11 })], speed: 1 }, [ins('a', 2, 3)]), [{ key: 'a:0', dropped: 'no-geometry' }], 'wordsOut after the part ends');
});

test('one placement rule: the mapper spans are the frames of timelineMap.spanToOutput pieces', () => {
  const geo = { segments: [seg('a', 0, 3, { frames: 86 }), seg('a', 3, 6, { speed: 1.25, speedSeam: true, frames: 72 }), seg('b', 0, 2, { frames: 60 })], speed: 1.05, shifts: { a: 0.1, b: 0 } };
  const list = [ins('a', 1, 4), ins('a', 4, 5.5, 7), ins('b', 0.5, 1.5, 2)];
  const spans = insertSpans(geo, list);
  const map = timelineMap(geo);
  assert.equal(spans.length, 3);
  list.forEach((i, k) => {
    const pieces = map.spanToOutput(i.takeId, i.from + geo.shifts[i.takeId], i.to + geo.shifts[i.takeId]);
    assert.deepEqual([spans[k].startFrame, spans[k].endFrame], [Math.floor(pieces[0].start * 30 + 1e-6), Math.ceil(pieces.at(-1).end * 30 - 1e-6)]);
  });
});
