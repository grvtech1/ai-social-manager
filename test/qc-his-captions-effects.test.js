// What the render files about his captions and effects, and what Check makes of it: an effect that is missing, a caption over his face, one that
// stands still, and a voice without a caption. Each with a true and a false case. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionTimes, joinedSpans, notesInTime, overFaceTimes } from '../src/media/render-record.js';
import { effectsMissingCheck } from '../src/qc/effects-missing.js';
import { captionLongCheck } from '../src/qc/caption-times.js';
import { captionClearanceCheck } from '../src/qc/caption-clearance.js';
import { captionFollowCheck } from '../src/qc/checks.js';
import { captionGaps } from '../src/critic/captions.js';
import { wayTo } from '../public/v5/features/review/ways.model.js';

const STAMP = { id: 'fx1', effect: 'stamp', v: 1, anchor: { sceneId: 's1', takeId: 't1', firstWord: 4, lastWord: 5 }, params: { word: '28 SEPT' } };
const ZOOM = { id: 'fx2', effect: 'zoom', v: 1, anchor: { sceneId: 's2', takeId: 't1', firstWord: 9, lastWord: 9 }, params: {} };
const pkg = { editSettings: { effects: [STAMP, ZOOM] } };
const word = (sceneId, index, start) => ({ takeId: 't1', sceneId, index, start, end: start + 0.3 });
const WORDS = [word('s1', 3, 51.9), word('s1', 4, 52.304), word('s1', 5, 52.7)];
const left = (id, message) => ({ id, effect: id === 'fx1' ? 'stamp' : 'zoom', drawn: false, message });

test('a note of the render gets the second its words are said at; words that are not in the video give none', () => {
  const notes = notesInTime([left('fx1', 'x'), left('fx2', 'y'), left('gone', 'z')], pkg.editSettings.effects, WORDS);
  assert.deepEqual(notes.map((n) => n.at), [52.3, undefined, undefined]);
});

test('an effect that is not in the video is named with its words, its place and the reason, and leads to Edit there', () => {
  const footageNotes = notesInTime([left('fx1', 'Another effect already lays the picture on the desk here.'), { ...left('fx2', 'x'), drawn: true }], pkg.editSettings.effects, WORDS);
  const row = effectsMissingCheck(pkg, { footageNotes });
  assert.equal(row.status, 'warn');
  assert.equal(row.detail, 'Your stamp "28 SEPT" at 52.3 s is not in the video: another effect already lays the picture on the desk here.');
  assert.equal(wayTo({ item: { id: 'c1' } }, row, 'edit').href, '#/edit/c1?at=52.3');
});

test('every effect drawn, or no effect at all: no line', () => {
  assert.equal(effectsMissingCheck(pkg, { footageNotes: [{ ...left('fx1', 'A pop-up is near.'), drawn: true }] }), null);
  assert.equal(effectsMissingCheck({}, {}), null);
  assert.equal(effectsMissingCheck(pkg, null), null);
});

test('many missing effects: three by name, the rest as a number', () => {
  const row = effectsMissingCheck({}, { footageNotes: [1, 2, 3, 4, 5].map((n) => ({ id: `x${n}`, effect: 'zoom', drawn: false, message: '' })) });
  assert.equal(row.detail.match(/Your zoom in is not in the video\./g).length, 3);
  assert.match(row.detail, / And 2 more\.$/);
});

test('the captions as filed: their times and words, and the sentences whose caption he hid; a list made by hand files nothing', () => {
  const cues = [{ start: 0, end: 1.204, text: 'one two' }, { start: 1.204, end: 5, text: 'three' }];
  const onScreen = [{ changed: [{ start: 5, end: 7, words: [] }, { start: 7, end: 8, words: [{ text: 'typed' }] }] }, null];
  assert.deepEqual(captionTimes(cues, onScreen), { shown: [[0, 1.2, 'one two'], [1.2, 5, 'three']], off: [[5, 7]] });
  assert.equal(captionTimes(cues, null, { byHand: true }), null);
  assert.equal(captionTimes([], null), null);
  assert.deepEqual(joinedSpans([[4, 5], [0, 1], [1.1, 2]]), [[0, 2], [4, 5]]);
});

test('a caption longer than 3 s is named with its time; one of 3 s is not', () => {
  const shown = [[0, 3, 'fine'], [12.4, 16, 'and then']];
  assert.equal(captionLongCheck({ captionTimes: { shown, off: [] } }).detail, '"and then" stands for 3.6 s at 12.4 s. Is something said there that has no words?');
  assert.equal(captionLongCheck({ captionTimes: { shown: shown.slice(0, 1), off: [] } }), null);
  assert.equal(captionLongCheck({}), null, 'a video from before this was filed');
});

// His voice at -20 dB, silence at -70 dB, one reading every 10 ms.
const voice = (...spans) => Float64Array.from({ length: 1000 }, (_, f) => (spans.some(([a, b]) => f >= a * 100 && f < b * 100) ? -20 : -70));

test('a second of voice without a caption is found with its place', () => {
  const speech = voice([0, 2], [4.5, 6.1], [8, 8.6]);
  assert.deepEqual(captionGaps({ shown: [[0, 2.2, 'a']], speech, gate: -42 }), [{ from: 4.5, to: 8.6, said: 2.2 }]);
  assert.deepEqual(captionGaps({ shown: [[0, 2.2, 'a'], [7, 9, 'b']], speech, gate: -42 }), [{ from: 4.5, to: 6.1, said: 1.6 }]);
});

test('no gap: under a second, silence, or a sentence whose caption he hid himself', () => {
  assert.deepEqual(captionGaps({ shown: [[0, 2, 'a']], speech: voice([0, 2], [4, 4.9]), gate: -42 }), []);
  assert.deepEqual(captionGaps({ shown: [[0, 2, 'a']], speech: voice([0, 2]), gate: -42 }), []);
  assert.deepEqual(captionGaps({ shown: [[0, 2, 'a']], off: [[4, 6]], speech: voice([0, 2], [4, 6]), gate: -42 }), []);
});

test('a caption over his face is measured: named with its seconds, clear is passed, and only an unmeasured face asks for his look', () => {
  const cues = [{ start: 3.2, end: 4 }, { start: 4, end: 5.1 }, { start: 8, end: 10.4 }];
  const overFace = overFaceTimes([{ index: 0 }, { index: 1 }, { index: 2 }], cues);
  const of = (captionClearance) => captionClearanceCheck({ captionClearance });
  assert.deepEqual(overFace, [[3.2, 5.1], [8, 10.4]]);
  const over = of({ status: 'measured', zoneViolations: [{ index: 0, kind: 'over-face' }], overFace });
  assert.deepEqual([over.status, over.detail], ['warn', 'Captions stand over your face for 4.3 s: 3.2 s to 5.1 s; 8 s to 10.4 s.']);
  assert.equal(of({ status: 'measured', zoneViolations: [{ index: 0, kind: 'over-face' }] }).status, 'warn', 'a render from before the seconds were filed is not called clear');
  assert.equal(of({ status: 'measured', fallbacks: ['header'], headerHeight: 200 }).status, 'pass');
  for (const fallbacks of [['above-head'], ['header', 'above-head']]) assert.equal(of({ status: 'measured', fallbacks }).status, 'manual', 'his hair comes nearer in a zoom, and that is not measured');
  assert.equal(of({ status: 'measured' }), null);
  assert.equal(of({ status: 'unknown' }).status, 'manual');
  assert.equal(of({ status: 'unknown', fallbacks: ['header'], headerHeight: 200 }).status, 'manual');
});

test('what stopped the approval before still stops it: a caption over the followed face', () => {
  assert.equal(captionClearanceCheck({ captionClearance: { status: 'measured', overlapping: [{ index: 0 }], overFace: [[1, 2]] } }).status, 'fail');
  assert.equal(captionClearanceCheck({ captionClearance: { status: 'measured', overlapping: [{ index: 0 }] } }).status, 'fail');
});

test('a caption he hid and that shows again is said as that, not as "too fast to read"', () => {
  const row = captionFollowCheck({ captionIssues: [{ text: 'Your own caption words', kind: 'script_words', severity: 'warn', reason: 'It shows.' }] });
  assert.deepEqual([row.id, row.status, row.detail], ['captions.followed', 'warn', 'It shows.']);
});
