// App v5 P1C (PR C4): times after cuts (public/v5/features/edit/clock.model.js). Pure. Kept words in order; a gap with
// left-out words in it becomes min(gap before, gap after, rules.keep); a long gap becomes rules.keep; all divided by the
// pace. The join cuts on his sound, so this is "about": the screen says "Times are after cuts (about)".
import test from 'node:test';
import assert from 'node:assert/strict';
import { pauseRules, outputClock, lineTime, insertSpan, clockText, lengthText, promiseText } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} ${a} vs ${b}`);

test('pauseRules: the join face rules (over 0.8 s kept at 0.3 s) scaled 0.6 to 1.4', () => {
  assert.deepEqual(pauseRules(), { long: 0.8, keep: 0.3 });
  const big = pauseRules(1.4);
  near(big.long, 1.12);
  near(big.keep, 0.42);
  near(pauseRules(9).long, 1.12, 'clamped');
  near(pauseRules('x').long, 0.8, 'not a number = 1');
});

test('outputClock: kept words placed on the output clock (cut words and the false start left out)', () => {
  const c = outputClock(doc, { rules: RULES, speed: 1 });
  const expected = { 3: 0, 4: 0.36, 5: 0.72, 6: 1.3, 9: 1.88, 10: 2.24, 11: 2.6, 12: 2.96, 13: 3.84, 14: 4.2, 15: 4.56, 17: 4.92 };
  for (const [i, t] of Object.entries(expected)) near(c.starts[i], t, `word ${i}`);
  assert.equal(c.starts[0], null, 'a cut word has no output time');
  assert.equal(c.starts[7], null, 'nor a retake word');
  near(c.end, 5.2, 'end');
});

test('outputClock: the pace divides every time', () => {
  const c = outputClock(doc, { rules: RULES, speed: 1.04 });
  near(c.end, 5.2 / 1.04);
  near(c.starts[13], 3.84 / 1.04);
});

test('lineTime: a line starts at its first kept word; a retake line has no time', () => {
  const c = outputClock(doc, { rules: RULES, speed: 1 });
  const round = (x) => (x === null ? null : Math.round(x * 1000) / 1000);
  assert.deepEqual(doc.lines.map((l) => round(lineTime(doc, c, l))), [0, null, 1.88, 3.84]);
});

test('insertSpan: from its first kept word to the end of its last kept word, on the output clock', () => {
  const c = outputClock(doc, { rules: RULES, speed: 1 });
  const s = insertSpan(doc, c, doc.inserts[1]);
  near(s.from, 3.84);
  near(s.to, 4.84);
});

test('clockText and lengthText: m:ss, and "take length -> output length"', () => {
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(5.2), '0:05');
  assert.equal(clockText(72.4), '1:12');
  assert.equal(clockText(null), '');
  assert.equal(lengthText(72, { end: 54.3 }), '1:12 → 0:54');
});

test('no kept words: end 0, no throw', () => {
  const empty = buildDoc({ pkg: { scenes: [] }, take: null, rules: RULES });
  assert.equal(outputClock(empty, { rules: RULES }).end, 0);
});

test('promiseText: the length his series promises, beside the length of the video; nothing for a series without one', () => {
  assert.equal(promiseText({ topic: { series: 'AI in 30 Seconds' } }), 'Your series "AI in 30 Seconds" says 30 s at most.');
  assert.equal(promiseText({ topic: { series: 'AI at Work' } }), '');
  assert.equal(promiseText(null), '');
});
