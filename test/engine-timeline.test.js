// Slice 1A B2: the exact timeline of a native 3D reel (its engine segments on the frame grid, its on-screen words) and the
// explicit table that maps engine segment ids to package scene ids, written at render time. Pure.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineTimeline, mapSegments } from '../src/reels/engine-timeline.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// B1's offline fixture (vendored): 3 s at 30 fps, chapters one 0-1.5 (scene card) and two 1.5-3 (scene num)
const FIXTURE = JSON.parse(fs.readFileSync(path.join(HERE, 'engine', 'fixtures', 'range.spec.json'), 'utf8'));
const PKG = [{ id: 'hook', narration: 'first' }, { id: 'result', narration: 'second' }];

test('engineTimeline: the B1 fixture gives two segments (its chapters) on the frame grid and one caption cue per headline', () => {
  const { timeline, problem } = engineTimeline(FIXTURE);
  assert.equal(problem, null);
  assert.deepEqual(timeline, {
    fps: 30, durationS: 3, segmentsFrom: 'chapters',
    scenes: [{ segmentId: 'one', start: 0, end: 1.5 }, { segmentId: 'two', start: 1.5, end: 3 }],
    captions: [
      { start: 0, end: 1.5, words: [{ start: 0.1, text: 'first' }, { start: 0.6, text: 'scene' }] },
      { start: 1.5, end: 3, words: [{ start: 1.6, text: 'second' }, { start: 2.1, text: 'scene' }] },
    ],
  });
});

test('engineTimeline: without chapters the beats are the segments; times snap to whole frames; the end clamps to the reel', () => {
  const spec = { fps: 30, duration: 2.01, beats: [{ id: 'b1', a: 0, b: 1.011 }, { id: 'b2', a: 1.011, b: 2.04 }] };
  const { timeline } = engineTimeline(spec);
  assert.deepEqual(timeline.scenes, [{ segmentId: 'b1', start: 0, end: 1 }, { segmentId: 'b2', start: 1, end: 2 }]);
  assert.equal(timeline.durationS, 2);
  assert.deepEqual(timeline.captions, []);
  assert.equal(timeline.segmentsFrom, 'beats', 'review fix LOW 7: Review keeps the old look for an unmapped beats reel');
});

test('engineTimeline: segments with a gap, an overlap, a late start, a short end, duplicate or missing ids give no timeline (and say why)', () => {
  const base = { fps: 30, duration: 2 };
  const bad = [
    [{ id: 'a', a: 0, b: 1 }, { id: 'b', a: 1.2, b: 2 }],
    [{ id: 'a', a: 0, b: 1.2 }, { id: 'b', a: 1, b: 2 }],
    [{ id: 'a', a: 0.5, b: 1 }, { id: 'b', a: 1, b: 2 }],
    [{ id: 'a', a: 0, b: 1 }, { id: 'b', a: 1, b: 1.5 }],
    [{ id: 'a', a: 0, b: 1 }, { id: 'a', a: 1, b: 2 }],
    [{ a: 0, b: 1 }, { id: 'b', a: 1, b: 2 }],
  ];
  for (const chapters of bad) {
    const r = engineTimeline({ ...base, chapters });
    assert.equal(r.timeline, null, JSON.stringify(chapters));
    assert.match(r.problem, /segment/);
  }
  assert.equal(engineTimeline({ ...base }).timeline, null, 'no chapters and no beats');
});

test('mapSegments: two segments onto two package scenes by position (the table says so, row by row)', () => {
  const { timeline } = engineTimeline(FIXTURE);
  assert.deepEqual(mapSegments(timeline.scenes, PKG), { v: 1, by: 'position', reason: null, rows: [
    { segmentId: 'one', sceneId: 'hook', start: 0, end: 1.5 }, { segmentId: 'two', sceneId: 'result', start: 1.5, end: 3 }] });
});

test('mapSegments: segment ids that ARE the package scene ids, in package order, map by id', () => {
  const segs = [{ segmentId: 'hook', start: 0, end: 1 }, { segmentId: 'result', start: 1, end: 2 }];
  assert.equal(mapSegments(segs, PKG).by, 'id');
  assert.deepEqual(mapSegments(segs, PKG).rows.map((r) => r.sceneId), ['hook', 'result']);
});

test('mapSegments: wrong order, a count mismatch, a partial id match or no segments map nothing (never a guess)', () => {
  const seg = (ids) => ids.map((id, i) => ({ segmentId: id, start: i, end: i + 1 }));
  const cases = [
    [seg(['result', 'hook']), 'wrong_order'],
    [seg(['a', 'b', 'c']), 'count_mismatch'],
    [seg(['hook']), 'count_mismatch'],
    [seg(['hook', 'other']), 'partial_ids'],
    [[], 'no_segments'],
  ];
  for (const [segs, reason] of cases) {
    const m = mapSegments(segs, PKG);
    assert.equal(m.by, null, reason);
    assert.equal(m.reason, reason);
    assert.ok(m.rows.every((r) => r.sceneId === null), reason);
  }
});

test('repeated: the same spec and package give the same table and timeline every time (same ids on every filing)', () => {
  const a = engineTimeline(FIXTURE);
  const b = engineTimeline(JSON.parse(JSON.stringify(FIXTURE)));
  assert.deepEqual(a, b);
  assert.deepEqual(mapSegments(a.timeline.scenes, PKG), mapSegments(b.timeline.scenes, PKG));
});
