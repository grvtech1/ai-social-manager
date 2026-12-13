// A speed seam is not a cut: the sound runs straight on, so no 12 ms fade there (a real cut keeps its fades).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { joinArgs } from '../src/media/assemble.js';
import { joinPart } from '../src/edit/speed-ranges.js';

const FACTS = { 'a.mp4': { hdr: false, audio: true } };
const graphOf = (args) => args[args.indexOf('-filter_complex') + 1];
const soundOf = (graph, k) => graph.split(';').filter((c) => c.includes(`[a${k}]`) && c.includes('afade')).join('');
const fadeIn = (s) => /afade=t=in/.test(s);
const fadeOut = (s) => /afade=t=out/.test(s);

const SEGS = [
  { file: 'a.mp4', in: 0, out: 1, f0: 0, f1: 30, frames: 30 },
  { file: 'a.mp4', in: 1, out: 2, f0: 30, f1: 60, frames: 25, speed: 1.2, speedSeam: true },
  { file: 'a.mp4', in: 2, out: 3, f0: 60, f1: 90, frames: 30, speedSeam: true },
  { file: 'a.mp4', in: 5, out: 6, f0: 150, f1: 180, frames: 30 },
];

test('joinArgs: no fade on either side of a speed seam, the fades stay at a real cut and at the ends', () => {
  const graph = graphOf(joinArgs(SEGS, FACTS, 'o.mp4'));
  const [p0, p1, p2, p3] = [0, 1, 2, 3].map((k) => soundOf(graph, k));
  assert.deepEqual([fadeIn(p0), fadeOut(p0)], [true, false], 'the first part: fade in at the start, none at the seam');
  assert.deepEqual([fadeIn(p1), fadeOut(p1)], [false, false], 'a part between two seams: none');
  assert.deepEqual([fadeIn(p2), fadeOut(p2)], [false, true], 'the seam before it has none; the real cut after it has one');
  assert.deepEqual([fadeIn(p3), fadeOut(p3)], [true, true], 'a part after a real cut keeps both');
});

test('joinArgs: a join with no speed seam keeps every fade as before', () => {
  const graph = graphOf(joinArgs(SEGS.map(({ speedSeam, ...s }) => s), FACTS, 'o.mp4'));
  for (let k = 0; k < 4; k += 1) assert.deepEqual([fadeIn(soundOf(graph, k)), fadeOut(soundOf(graph, k))], [true, true]);
});

test('joinArgs: the first part of a join is never a seam (its fade in stays)', () => {
  const graph = graphOf(joinArgs([{ ...SEGS[1] }], FACTS, 'o.mp4'));
  assert.equal(fadeIn(soundOf(graph, 0)), true);
});

test('joinArgs: a seam across a batch edge is told with seamBefore / seamAfter', () => {
  const graph = graphOf(joinArgs([SEGS[0]], FACTS, 'o.mp4', { seamAfter: true }));
  assert.deepEqual([fadeIn(soundOf(graph, 0)), fadeOut(soundOf(graph, 0))], [true, false]);
  const next = graphOf(joinArgs([SEGS[3]], FACTS, 'o.mp4', { seamBefore: true }));
  assert.deepEqual([fadeIn(soundOf(next, 0)), fadeOut(soundOf(next, 0))], [false, true]);
});

test('joinPart: the part handed to the join carries its own speed and speed seam, and nothing for a plain part', () => {
  const base = { in: 1, out: 2, f0: 30, f1: 60, frames: 25, lineId: 'l', sceneId: 's', takeId: 't' };
  assert.deepEqual(joinPart('t.mp4', { ...base, speed: 1.2, speedSeam: true }), { file: 't.mp4', in: 1, out: 2, f0: 30, f1: 60, frames: 25, speed: 1.2, speedSeam: true });
  assert.deepEqual(joinPart('t.mp4', base), { file: 't.mp4', in: 1, out: 2, f0: 30, f1: 60, frames: 25 });
});
