// A speed seam is not a cut: the sound runs straight on, so no 12 ms fade there (a real cut keeps its fades).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { indexedTake } from './indexed-take-fixture.js';
import { joinArgs, joinTakes } from '../src/media/assemble.js';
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

// --- a seam on the edge of a batch (joinInto hands each batch its neighbours' seams) ---

/** joinTakes over 5 six-frame parts of one take, 2 parts per FFmpeg; `seams` = the indices that carry straight on from the part before. */
async function batchedJoin(seams) {
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'join-seam-'));
  try {
    const take = await indexedTake(dir, { audio: true });
    const segments = [0, 1, 2, 3, 4].map((i) => ({ file: take, in: (i * 6) / 30, out: (i * 6 + 6) / 30, f0: i * 6, f1: i * 6 + 6, frames: 6, ...(seams.includes(i) ? { speedSeam: true } : {}) }));
    const calls = [];
    const run = async (args) => { calls.push(args); fs.writeFileSync(args.at(-1), ''); return {}; };
    await joinTakes({ segments, out: path.join(dir, 'joined.mp4'), batch: 2, run, match: {} });
    return calls.filter((args) => args.includes('-filter_complex')).map((args) => graphOf(args));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const fadesOf = (graph, k) => [fadeIn(soundOf(graph, k)), fadeOut(soundOf(graph, k))];

test('joinTakes in batches: a speed seam on a batch edge has no fade on either side, every real cut keeps its fades', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  // parts 0 1 | 2 3 | 4: seams before part 2 and part 4 (both batch edges) and before part 3 (inside a batch)
  const [b0, b1, b2] = await batchedJoin([2, 3, 4]);
  assert.deepEqual([fadesOf(b0, 0), fadesOf(b0, 1)], [[true, true], [true, false]], 'batch 0: the cut before part 1 keeps its fades; no fade out at the seam into part 2');
  assert.deepEqual([fadesOf(b1, 0), fadesOf(b1, 1)], [[false, false], [false, false]], 'batch 1: seam in from batch 0, seam inside, seam out to batch 2');
  assert.deepEqual(fadesOf(b2, 0), [false, true], 'batch 2: no fade in at the seam; the end keeps its fade out');
});

test('joinTakes in batches: a join with no speed seam keeps every fade, and a first part flagged as a seam keeps its fade in', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const plain = await batchedJoin([]);
  plain.forEach((graph, b) => [0, 1].forEach((k) => { if (b * 2 + k < 5) assert.deepEqual(fadesOf(graph, k), [true, true], `part ${b * 2 + k}`); }));
  const [first] = await batchedJoin([0]);
  assert.equal(fadeIn(soundOf(first, 0)), true, 'the join starts there: nothing before it to run on from (as in a join with one FFmpeg)');
});
