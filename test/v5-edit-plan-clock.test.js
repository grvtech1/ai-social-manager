// The one clock of the Edit screen (public/v5/features/edit/clock.model.js, plan.model.js): the join's own plan as the screen's clock, and the estimate that
// stands in for it between a change and its answer. Pure, made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { insertSpan, lengthAt, lengthSaid, lengthText, lineTime, outputClock, pauseRules, takeTime, videoOrder, videoTime } from '../public/v5/features/edit/clock.model.js';
import { learnedFrom, planClock } from '../public/v5/features/edit/plan.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { createRoll } from '../public/v5/features/edit/roll.model.js';
import { readable } from '../public/v5/features/edit/roll.plan.model.js';
import { PKG, ROLL, TAKES, said } from './v5-edit-roll-fixture.js';

const near = (a, b, what = '', by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);
const TIGHT = pauseRules(1, 'tight');
// Three sentences in three points, a second of quiet between them: 0.5 to 1.2, 2.2 to 2.9, 3.9 to 4.6.
const WORDS = said([['One'], ['two.', 1], ['Three'], ['four.', 1], ['Five'], ['six.']]);
const line = (id, a, b) => ({ id, sceneId: id, takeId: 'tk', status: 'kept', text: 'x', start: WORDS[a].start, end: WORDS[b].end });
const [L1, L2, L3] = [line('s1:0', 0, 1), line('s2:0', 2, 3), line('s3:0', 4, 5)];
const pkgOf = (lines = [L1, L2, L3], more = {}) => ({ takePlan: { engine: 'lines', lines, ...more }, editSettings: {} });
const docOf = (pkg, words = WORDS, rules = TIGHT) => buildDoc({ pkg, take: { id: 'tk', words }, rules });
const round = (list) => list.map((p) => [p.from, p.to, p.at, p.rate].map((x) => Math.round(x * 1000) / 1000));

test('the pause rule: the short pauses for a video from his recording, the long ones for the others; both go with his own scale', () => {
  assert.deepEqual(pauseRules(1, 'tight'), { long: 0.8, keep: 0.22, from: 0.36 });
  near(pauseRules(1.4, 'tight').from, 0.504);
  assert.deepEqual(pauseRules(1, 'loose'), { long: 0.8, keep: 0.3 });
});

test('the estimate: with the short pauses every quiet over 0.36 s is made short, and only the long ones are told in the text', () => {
  const words = said([['One'], ['two', 0.5], ['three.', 1], ['Four'], ['five.']]);
  const doc = docOf(pkgOf([{ ...L1, end: words[2].end }, { ...L2, start: words[3].start, end: words[4].end }]), words);
  const clock = outputClock(doc, { rules: TIGHT });
  near(clock.starts[2] - clock.ends[1], 0.22, 'half a second is made short');
  near(clock.starts[3] - clock.ends[2], 0.22, 'so is a whole one');
  assert.deepEqual(doc.pauses.map((p) => p.afterWord), [2], 'a chip only where it was long');
  near(doc.pauses[0].saved, 0.78);
  assert.equal(clock.about, true);
});

test('the estimate knows what the video plays: from which second to which, and where that stands in the video', () => {
  const clock = outputClock(docOf(pkgOf()), { rules: TIGHT });
  assert.deepEqual(round(clock.pieces), [[0.5, 1.31, 0, 1], [2.09, 3.01, 0.81, 1], [3.79, 4.6, 1.73, 1]]);
  near(clock.end, 2.54, 'its length');
  const cut = outputClock(docOf(pkgOf(undefined, { wordCuts: [{ takeId: 'tk', ranges: [{ firstWord: 3, lastWord: 3, from: WORDS[3].start, to: WORDS[3].end }] }] })), { rules: TIGHT });
  assert.deepEqual(round(cut.pieces).map((p) => p.slice(0, 2)), [[0.5, 1.31], [2.09, 2.55], [3.85, 4.6]], 'after a cut word');
  const fast = outputClock(docOf(pkgOf(undefined, { speedRanges: [{ takeId: 'tk', firstWord: 2, lastWord: 3, from: WORDS[2].start, to: WORDS[3].end, speed: 1.25 }] })), { rules: TIGHT, speed: 1.05 });
  assert.deepEqual(fast.pieces.map((p) => p.rate), [1.05, 1.25, 1.05]);
  const [, second, third] = fast.pieces;
  near(second.at + (second.to - second.from) / 1.25, third.at, 'one part ends where the next begins', 0.03);
});

test('a point he moved: the words stand where the video has them, and the parts play in its order', () => {
  const pkg = pkgOf([L1, L3, L2]);
  const doc = docOf(pkg);
  const clock = outputClock(doc, { rules: TIGHT, order: videoOrder(doc, pkg.takePlan) });
  assert.deepEqual(clock.starts.map((s) => Math.round(s * 100) / 100), [0, 0.4, 1.84, 2.24, 0.92, 1.32]);
  near(lineTime(doc, clock, doc.lines[2]), 0.92, 'the last sentence of his recording comes second');
  assert.deepEqual(round(clock.pieces).map((p) => p.slice(0, 2)), [[0.5, 1.31], [3.79, 4.71], [2.09, 2.9]]);
  near(clock.end, 2.54);
});

const PLAN = {
  rev: 4, seconds: 2.9, pace: 1,
  takes: [{ id: 'tk', starts: [0.03, 0.43, 1.97, 2.37, null, 1.4], ends: [0.33, 0.73, 2.27, 2.67, null, 1.7] }],
  pieces: [{ takeId: 'tk', in: 0.47, out: 1.4, at: 0, rate: 1 }, { takeId: 'tk', in: 3.83, out: 4.8, at: 0.93, rate: 1 }, { takeId: 'tk', in: 2.13, out: 3.13, at: 1.9, rate: 1 }],
  lines: [],
};

test('the plan of the join is the clock of the screen, for a video of one take', () => {
  const pkg = pkgOf([L1, L3, L2]);
  const doc = docOf(pkg);
  const clock = planClock(PLAN, doc);
  assert.deepEqual([clock.end, clock.pace, clock.about], [2.9, 1, undefined]);
  assert.deepEqual(clock.starts, PLAN.takes[0].starts);
  assert.equal(clock.ends[1], 0.73);
  assert.equal(lineTime(doc, clock, doc.lines[2]), 1.4, 'its first word has no place in the video: the next one says where the sentence is');
  assert.deepEqual(round(clock.pieces), [[0.47, 1.4, 0, 1], [3.83, 4.8, 0.93, 1], [2.13, 3.13, 1.9, 1]]);
  const cut = docOf(pkgOf(undefined, { wordCuts: [{ takeId: 'tk', ranges: [{ firstWord: 0, lastWord: 0, from: WORDS[0].start, to: WORDS[0].end }] }] }));
  assert.equal(planClock(PLAN, cut).starts[0], null, 'a word that is cut has no time, whatever a plan says');
  assert.equal(planClock({ ...PLAN, takes: [] }, doc).starts[0], null, 'a word the join left out');
});

test('the plan on a video of several takes: each part stands on its take\'s place on the screen, with what it plays before and after it', () => {
  const roll = createRoll({ pkg: PKG, takes: TAKES, roll: ROLL });
  const doc = buildDoc({ pkg: readable(PKG, roll), take: roll.take, rules: TIGHT });
  const all = (list) => Object.fromEntries(['starts', 'ends'].map((side, n) => [side, list.words.map((w, i) => (list.kept(i) ? list.at + (n ? w.end : w.start) - list.in : null))]));
  const plan = {
    rev: 1, seconds: 6, pace: 1, lines: [],
    takes: [{ id: 'ta', ...all({ words: TAKES[0].words, kept: (i) => i < 3, at: 0, in: 0.2 }) }, { id: 'tb', ...all({ words: TAKES[1].words, kept: (i) => i < 4, at: 2, in: 0.4 }) }],
    pieces: [{ takeId: 'ta', in: 0.2, out: 2.05, at: 0, rate: 1 }, { takeId: 'tb', in: 0.4, out: 2.4, at: 2, rate: 1 }],
  };
  const clock = planClock(plan, doc, roll);
  const [first, second] = clock.pieces;
  const [a, b] = roll.pieces;
  assert.equal(first.from, a.at);
  near(first.lead, a.a - 0.2, 'what stands before the edge of the screen\'s part');
  near(first.at, first.lead, 'so the part begins that much later in the video');
  near(first.to, a.at + 2.05 - a.a, 'inside the screen\'s part it ends where the join ends');
  near(second.from, b.at + 0.4 - b.a);
  near(second.to, b.at + b.b - b.a);
  near(second.tail, 2.4 - b.b, 'and what comes after the edge');
  assert.deepEqual([first.tail, second.lead], [undefined, undefined]);
  for (const text of ['Hello', 'Open']) {
    const w = doc.words.find((x) => x.text === text);
    near(videoTime(clock)(w.start), clock.starts[w.i], text, 0.002);
  }
  assert.equal(clock.starts[doc.words.findIndex((w) => w.text === 'Umm')], null);
});

test('after a cut the estimate starts from the last plan, so the length hardly jumps where the heard words swallowed a pause', () => {
  // "ready?" is heard over 2.8 s: the word and the quiet after it; the join knows better
  const words = [['Are', 0.5, 0.8], ['you', 0.9, 1.2], ['ready?', 1.3, 4.1], ['Then', 4.2, 4.5], ['come', 4.6, 4.9], ['along', 5, 5.3], ['now.', 5.4, 5.7]].map(([text, start, end], index) => ({ index, text, start, end }));
  const lines = [{ ...L1, end: 5.7 }];
  const doc = docOf(pkgOf(lines), words);
  const plan = { rev: 1, seconds: 3.05, pace: 1, lines: [], takes: [{ id: 'tk', starts: [0.03, 0.43, 0.83, 1.35, 1.75, 2.15, 2.55], ends: [0.33, 0.73, 1.29, 1.65, 2.05, 2.45, 2.85] }], pieces: [{ takeId: 'tk', in: 0.47, out: 1.76, at: 0, rate: 1 }, { takeId: 'tk', in: 4.14, out: 5.9, at: 1.29, rate: 1 }] };
  const cut = docOf(pkgOf(lines, { wordCuts: [{ takeId: 'tk', ranges: [{ firstWord: 5, lastWord: 5, from: 5, to: 5.3 }] }] }), words);
  const truth = 3.05 - 0.4;
  const known = learnedFrom(plan, doc);
  near(outputClock(cut, { rules: TIGHT, known }).end, truth, 'from the last plan', 0.2);
  assert.ok(outputClock(cut, { rules: TIGHT }).end - truth > 1.5, 'the heard words alone are far off');
  const same = outputClock(doc, { rules: TIGHT, known });
  near(same.end, 3.05, 'nothing changed: nothing moves');
  same.starts.forEach((s, i) => near(s, plan.takes[0].starts[i], `word ${i}`));
  const slower = outputClock(docOf(pkgOf(lines, { speedRanges: [{ takeId: 'tk', firstWord: 3, lastWord: 6, from: 4.2, to: 5.7, speed: 1.25 }] }), words), { rules: TIGHT, known });
  near(slower.end, 1.35 + 1.5 / 1.25 + 0.2, 'a part made faster is shorter by its speed', 0.07);
});

test('the video\'s second for a second of his recording, and back: a part that is out counts as the moment of the cut', () => {
  const clock = planClock(PLAN, docOf(pkgOf([L1, L3, L2])));
  const at = videoTime(clock);
  near(at(1), 0.53);
  near(at(1.9), 0.93, 'in a removed pause: where the part before it ended');
  near(at(2.5), 1.9 + 2.5 - 2.13, 'the point that was moved to the end');
  near(at(0), 0, 'before the first part');
  near(at(9), 0.93 + 4.8 - 3.83, 'after the last part of the recording');
  const back = takeTime(clock);
  near(back(0.53), 1);
  near(back(0.93), 3.83, 'a cut belongs to the part that comes');
  near(back(2.27), 2.5);
  near(back(99), 3.13, 'past the end: the end of the last part of the video');
  assert.equal(videoTime({ pieces: [] })(3), 0);
  assert.equal(takeTime({ pieces: [] })(3), 0);
});

test('how long it gets at another speed: what plays at the pace changes, a part with its own speed does not', () => {
  const clock = { end: 10, pace: 1, pieces: [{ from: 0, to: 8, at: 0, rate: 1 }, { from: 8, to: 10.5, at: 8, rate: 1.25 }] };
  near(lengthAt(clock, 1), 10);
  near(lengthAt(clock, 1.25), 8 / 1.25 + 2);
  near(lengthAt({ ...clock, pace: 1.25, end: 8.4, pieces: [{ from: 0, to: 8, at: 0, rate: 1.25 }, { from: 8, to: 10.5, at: 6.4, rate: 1.25 }] }, 1), 10.5, 'the same speed by chance counts as the pace', 0.01);
});

test('an estimate says "about", the plan does not', () => {
  assert.equal(lengthSaid({ end: 76.4 }), '1:16');
  assert.equal(lengthSaid({ end: 76.4, about: true }), 'about 1:16');
  assert.equal(lengthSaid({ end: 76.4, about: true }, 54), 'about 0:54');
  assert.equal(lengthText(119, { end: 76.4 }), '1:59 → 1:16');
  assert.equal(lengthText(119, { end: 76.4, about: true }), '1:59 → about 1:16');
});

test('a picture over his words stands from the first of them that is in the video to the end of the last', () => {
  const doc = docOf(pkgOf([L1, L3, L2]));
  assert.deepEqual(insertSpan(doc, planClock(PLAN, doc), { fromWord: 0, toWord: 1 }), { from: 0.03, to: 0.73 });
  assert.equal(insertSpan(doc, planClock(PLAN, doc), { fromWord: 4, toWord: 4 }), null);
});
