// Section 6, "not overdone": every rule has a case that passes and a case that fails, with one plain sentence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { RULES, coverProblem, oneSoundAtATime, warnings, zoomRoom } from '../src/footage-fx/rules.js';
import { WORDS, clip, whip, zoom } from './footage-fx-helpers.js';

const plan = (effects, { busy, ...extra } = {}) => planFootage({ clip: clip(extra), words: WORDS, effects, busy });
const messages = (result) => result.notes.map((n) => `${n.id} ${n.drawn ? 'warn' : 'refuse'}: ${n.message}`);
const part = (id, startFrame, frames = 30, { effect = 'zoom', big = true } = {}) => ({ id, effect, startFrame, frames, big });
const warned = (parts, busy = []) => warnings(parts, busy).map((w) => `${w.id}: ${w.message}`);

test('the values are in one block', () => {
  assert.deepEqual(
    [RULES.bigEvery, RULES.bigMost, RULES.gap, RULES.bigGap, RULES.whipsMost, RULES.calm, RULES.zoomCap],
    [300, 5, 45, 120, 3, 30, 1.3],
  );
});

test('big effects: one in 10 s; a small zoom is not big', () => {
  assert.deepEqual(warned([part('fx1', 30), part('fx2', 330, 30, { effect: 'whip' })]), []);
  assert.deepEqual(warned([part('fx1', 30), part('fx2', 329, 30, { effect: 'whip' })]), ['fx2: Big effects come close together. Keep 10 seconds between two of them.']);
  assert.deepEqual(warned([part('fx1', 30, 30, { big: false }), part('fx2', 200)]), []);
});

test('big effects: at most 5 in a video', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => part(`fx${i + 1}`, 30 + i * 400, 30, { effect: i % 2 ? 'whip' : 'zoom' }));
  assert.deepEqual(warned(many(5)), []);
  assert.deepEqual(warned(many(6)), ['fx6: More than 5 big effects in one video is a lot.']);
});

test('gaps: 1.5 s between any two effects, 4 s between two big ones', () => {
  const small = { big: false };
  assert.deepEqual(warned([part('fx1', 30, 30, small), part('fx2', 105, 30, small)]), []);
  assert.deepEqual(warned([part('fx1', 30, 30, small), part('fx2', 104, 30, small)]), ['fx2: This effect comes less than 1.5 seconds after the one before.']);
  assert.ok(!warned([part('fx1', 30), part('fx2', 180)]).some((m) => m.includes('4 seconds')));
  assert.ok(warned([part('fx1', 30), part('fx2', 179)]).includes('fx2: Two big effects are less than 4 seconds apart.'));
});

test('whips: at most 3', () => {
  const whips = (n) => Array.from({ length: n }, (_, i) => part(`fx${i + 1}`, 30 + i * 400, 12, { effect: 'whip' }));
  assert.ok(!warned(whips(3)).some((m) => m.includes('whips')));
  assert.ok(warned(whips(4)).includes('fx4: More than 3 whips in one video is a lot.'));
});

test('calm after a big effect: nothing new for 1 s', () => {
  const busy = (startFrame) => [{ what: 'a card', startFrame, frames: 30 }];
  assert.deepEqual(warned([part('fx1', 30)], busy(90)), []);
  assert.deepEqual(warned([part('fx1', 30)], busy(89)), ['fx1: Something new starts less than 1 second after this effect.']);
});

test('the same effect three times in a row', () => {
  const run = (effects) => warned(effects.map((effect, i) => part(`fx${i + 1}`, 30 + i * 400, 30, { effect })));
  assert.deepEqual(run(['zoom', 'zoom', 'whip', 'zoom']), []);
  assert.deepEqual(run(['zoom', 'zoom', 'zoom']), ['fx3: The same effect three times in a row gets tiring.']);
});

test('two big things at once: refused, and it says which one is there', () => {
  assert.equal(plan([zoom('fx1', 10)], { busy: [{ what: 'a full-screen card', startFrame: 200, frames: 30 }] }).parts.length, 1);
  const refused = plan([zoom('fx1', 10)], { busy: [{ what: 'A full-screen card', startFrame: 100, frames: 30 }] });
  assert.deepEqual(refused.parts, []);
  assert.deepEqual(messages(refused), ['fx1 refuse: A full-screen card is on screen here, so the effect is not drawn.']);
});

test('two effects on the same frames: the later one is refused', () => {
  const result = plan([zoom('fx1', 10), zoom('fx2', 12)]);
  assert.deepEqual(result.parts.map((p) => p.id), ['fx1']);
  assert.deepEqual(messages(result), ['fx2 refuse: Another effect is already on screen here.']);
});

test('the first frame of the video is refused', () => {
  assert.equal(plan([zoom('fx1', 1)]).parts.length, 1); // word 1 = frame 9, the zoom starts on frame 1
  const early = plan([zoom('fx1', 0)]);
  assert.deepEqual(early.parts, []);
  assert.deepEqual(messages(early), ['fx1 refuse: An effect cannot start on the first frame of the video.']);
});

test('nothing is laid on the captions, under the app buttons, or on his face, hands or mic', () => {
  const zones = [{ name: 'captions', x: 0, y: 1400, w: 1080, h: 200 }, { name: 'buttons', x: 0, y: 1700, w: 1080, h: 220 }];
  const him = { boxes: [{ x: 300, y: 500, w: 480, h: 900 }] };
  const on = (box) => coverProblem([box], { zones, him });
  assert.equal(on({ x: 40, y: 100, w: 200, h: 200 }), null);
  assert.equal(on({ x: 40, y: 1350, w: 200, h: 100 }), 'This would cover the captions.');
  assert.equal(on({ x: 40, y: 1800, w: 200, h: 100 }), 'This would sit under the app buttons.');
  assert.equal(on({ x: 250, y: 600, w: 100, h: 100 }), 'This would cover your face, hands or mic.');
  assert.equal(coverProblem([], { zones, him }), null);
});

test('the zoom size cap: the automatic zoom and the effect together are at most 1.3', () => {
  assert.equal(zoomRoom(1), 1.3);
  assert.ok(Math.abs(zoomRoom(1.12) - 1.1607) < 0.0001);
  assert.ok(zoomRoom(1.3) <= 1);
  assert.equal(plan([zoom('fx1', 10, 10, 'big')]).parts.length, 1);
  const full = planFootage({ clip: clip({ zooms: [{ startFrame: 60, frames: 90, scale: 1.3 }] }), words: WORDS, effects: [zoom('fx1', 10)] });
  assert.deepEqual(messages(full), ['fx1 refuse: This shot is already zoomed in as far as it can go.']);
});

test('one sound at a time: a second one close to it is dropped', () => {
  const s = (id, frame) => ({ id, frame, name: 'whoosh' });
  assert.deepEqual(oneSoundAtATime([s('fx1', 30), s('fx2', 45)]), [s('fx1', 30), s('fx2', 45)]);
  assert.deepEqual(oneSoundAtATime([s('fx2', 44), s('fx1', 30)]), [s('fx1', 30)]);
});

test('a plan carries its warnings and keeps the effect (his choice)', () => {
  const result = planFootage({ clip: clip(), words: WORDS, effects: [zoom('fx1', 24), whip('fx2', 33)] });
  assert.equal(result.parts.length, 2);
  assert.ok(result.notes.every((n) => n.drawn));
  assert.ok(messages(result).includes('fx2 warn: Two big effects are less than 4 seconds apart.'));
});
