// The three sound cues of a 3D repair shot (src/reels/shot-repair-cues.js): a whoosh while the part slides, a thud on the contact frame, a click when the latch closes.
// Pure: the cues are made from the spec of the shot with the vendored cue rules; no sound is made here.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { specFromLine } from '../src/reels/spec-from-line.js';
import { repairCues, repairCuesAt } from '../src/reels/shot-repair-cues.js';

const NAMES = new Set(['whoosh', 'thud', 'click', 'pop']);
const repairSpec = (seconds, seatT) => specFromLine({ line: { lineId: 's1', narration: 'Fix it' }, timing: { seconds }, action: 'repair', ...(seatT === undefined ? {} : { seatT }) }).spec;
const clone = (spec) => JSON.parse(JSON.stringify(spec));

test('a repair shot has exactly three pinned cues in time order: guide, seat, latch', () => {
  const r = repairCues({ spec: repairSpec(3), names: NAMES });
  assert.deepEqual(r.cues.map((c) => c.id), ['guide', 'seat', 'latch']);
  assert.deepEqual(r.cues.map((c) => c.sfx), ['whoosh', 'thud', 'click']);
  assert.deepEqual(r.cues.map((c) => c.lvl), [-16, -10, -12]);
  assert.ok(r.cues.every((c) => c.pin === true && c.kind === 'event'));
  assert.deepEqual(r.dropped, []);
  assert.deepEqual(r.droppedAnon, []);
});

test('the seat cue is on the contact time exactly; the guide is a second before (not earlier than 0.2 s); the latch is 0.2 s after', () => {
  const r = repairCues({ spec: repairSpec(3), names: NAMES }); // seat 60 % of 3 s = frame 54 = 1.8 s
  const by = Object.fromEntries(r.cues.map((c) => [c.id, c.t]));
  assert.equal(by.seat, 54 / 30);
  assert.equal(by.guide, 0.8);
  assert.equal(by.latch, 2);
  assert.equal(r.seatFrame, 54);
  assert.equal(r.durationS, 3);
});

test('the shortest shot (1 s): the guide stops at 0.2 s and every cue is inside the shot', () => {
  const r = repairCues({ spec: repairSpec(1), names: NAMES }); // seat frame 18 = 0.6 s
  const by = Object.fromEntries(r.cues.map((c) => [c.id, c.t]));
  assert.equal(by.guide, 0.2);
  assert.equal(by.seat, 0.6);
  assert.equal(by.latch, 0.8);
  assert.ok(r.cues.every((c) => c.t < r.durationS));
});

test('the longest shot (15 s): frame of the seat is 270', () => {
  const r = repairCues({ spec: repairSpec(15), names: NAMES });
  assert.equal(r.seatFrame, 270);
  assert.equal(r.cues[1].t, 9);
});

test('a seat that is not on the 30 fps grid is refused, not rounded', () => {
  const spec = clone(repairSpec(3));
  spec.beats[0].params.seatT = 1.805;
  spec.beats[0].events = [1.805];
  assert.throws(() => repairCues({ spec, names: NAMES }), /frame/i);
});

test('the beat event must be the seat (the picture and the sound must agree)', () => {
  const spec = clone(repairSpec(3));
  spec.beats[0].events = [1.5];
  assert.throws(() => repairCues({ spec, names: NAMES }), /event/i);
});

test('a seat too late for the latch to close is refused', () => {
  const spec = clone(repairSpec(3));
  spec.beats[0].params.seatT = 89 / 30;
  spec.beats[0].events = [89 / 30];
  assert.throws(() => repairCues({ spec, names: NAMES }), /latch|rendered/i);
});

test('a spec that is not one repair beat is refused (two beats, other length, no seat)', () => {
  const two = clone(repairSpec(3));
  two.beats.push({ ...two.beats[0], id: 'b2' });
  assert.throws(() => repairCues({ spec: two, names: NAMES }), /one beat/i);
  const noSeat = clone(repairSpec(3));
  delete noSeat.beats[0].params.seatT;
  assert.throws(() => repairCues({ spec: noSeat, names: NAMES }), /seat/i);
  const long = clone(repairSpec(3));
  long.duration = 16;
  long.beats[0].b = 16;
  assert.throws(() => repairCues({ spec: long, names: NAMES }), /length|seconds/i);
});

test('an effect name the audio engine does not have is an error (never a silent drop)', () => {
  assert.throws(() => repairCues({ spec: repairSpec(3), names: new Set(['whoosh', 'click']) }), /thud/);
});

test('the same spec gives the same cues, and the result is frozen', () => {
  const a = repairCues({ spec: repairSpec(3), names: NAMES });
  const b = repairCues({ spec: repairSpec(3), names: NAMES });
  assert.deepEqual(a, b);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.cues));
});

test('the cues of the two numbers a finished job records (length, contact frame) are the cues of its spec', () => {
  const spec = repairSpec(3);
  const frame = Math.round(spec.beats[0].params.seatT * 30);
  assert.deepEqual(repairCuesAt({ durationS: 3, seatFrame: frame }), repairCues({ spec, names: NAMES }));
  assert.throws(() => repairCuesAt({ durationS: 3, seatFrame: 89 }), /latch|rendered/i);
  assert.throws(() => repairCuesAt({ durationS: 3, seatFrame: 1.5 }), /frame/i);
});

test('a contact time up to a millionth of a second off its frame is the frame\'s own time in the cues (so the save-time check gives the same cues)', () => {
  const spec = clone(repairSpec(3));
  spec.beats[0].params.seatT = 1.80000003;
  spec.beats[0].events = [1.80000003];
  const r = repairCues({ spec, names: NAMES });
  assert.equal(r.cues[1].t, 1.8);
  assert.deepEqual(r, repairCuesAt({ durationS: 3, seatFrame: 54 }));
});
