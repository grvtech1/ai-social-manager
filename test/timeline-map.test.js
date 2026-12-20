// The one mapping between his takes' clocks and the joined clip's (src/edit/timeline-map.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { FPS } from '../src/edit/cut.js';
import { outTime, timelineMap } from '../src/edit/timeline-map.js';
import { edit104, input104, LV } from './edit-104-fixture.js';

const FRAME = 1 / FPS;
const deepFreeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };

// A hand-made plan: take a 0-2 s at 1x, then 2-3 s at 1.25x (a speed seam), then take b 5-6 s at the pace (1.05x).
const SMALL = deepFreeze({
  speed: 1.05,
  segments: [
    { takeId: 'a', in: 0, out: 2, f0: 0, f1: 60, frames: 60, speed: 1 },
    { takeId: 'a', in: 2, out: 3, f0: 60, f1: 90, frames: 24, speed: 1.25, speedSeam: true },
    { takeId: 'b', in: 5, out: 6, f0: 150, f1: 180, frames: 29 },
  ],
});

test('outTime: a moment of a part at its rate, held to the part', () => {
  const seg = { startFrame: 30, in: 2, f0: 60, f1: 90 };
  assert.equal(outTime(seg, 2, 1.25), 1);
  assert.equal(outTime(seg, 3, 1.25), (30 + 30 / 1.25) / FPS);
  assert.equal(outTime(seg, 1, 1.25), 1, 'before the part: its start');
  assert.equal(outTime(seg, 9, 1.25), (30 + 24) / FPS, 'after the part: its end');
});

test('toOutput: each part at its own rate, the pace where a part has none, null where cut out', () => {
  const map = timelineMap(SMALL);
  assert.equal(map.toOutput('a', 1), 1);
  assert.equal(map.toOutput('a', 2.5), 2 + 0.5 / 1.25);
  assert.ok(Math.abs(map.toOutput('b', 5.525) - ((84 + (0.525 * FPS) / 1.05) / FPS)) < 1e-9);
  assert.equal(map.toOutput('a', 4), null, 'a moment no part keeps');
  assert.equal(map.toOutput('c', 1), null, 'a take the plan does not use');
  assert.equal(map.seconds, 113 / FPS);
});

test('toSource: the take moment the clip plays, back again, and null outside the clip', () => {
  const map = timelineMap(SMALL);
  assert.deepEqual(map.toSource(1), { takeId: 'a', t: 1 });
  const back = map.toSource(2.4);
  assert.equal(back.takeId, 'a');
  assert.ok(Math.abs(back.t - 2.5) < 1e-9);
  assert.equal(map.toSource(113 / FPS), null);
  assert.equal(map.toSource(-1), null);
});

test('spanToOutput: a span over a speed seam and a cut comes back in pieces with their rates', () => {
  const map = timelineMap(SMALL);
  const pieces = map.spanToOutput('a', 1.5, 2.75);
  assert.equal(pieces.length, 2);
  assert.deepEqual(pieces.map((p) => p.rate), [1, 1.25]);
  assert.equal(pieces[0].start, 1.5);
  assert.equal(pieces[0].end, 2);
  assert.equal(pieces[1].start, 2);
  assert.equal(pieces[1].end, 2 + 0.75 / 1.25);
  assert.deepEqual(map.spanToOutput('b', 0, 1), []);
});

test('review 104 with a line at 1.2x: the map gives each kept word where the plan put it', () => {
  const { story, words } = input104();
  const line = story.lines.filter((l) => l.status === 'kept')[3];
  const all = words[line.take];
  const idx = all.flatMap((w, i) => (w.start >= line.start - 0.001 && w.end <= line.end + 0.001 ? [i] : []));
  const range = { takeId: line.take, firstWord: idx[0], lastWord: idx.at(-1), from: all[idx[0]].start, to: all[idx.at(-1)].end, speed: 1.2 };
  const edit = deepFreeze(edit104({ speedRanges: [range] }));
  const map = timelineMap(edit);
  const off = LV.offsets[line.take];
  let checked = 0;
  for (const i of idx) {
    const t = all[i].start + off;
    const out = map.toOutput(line.take, t);
    if (out === null) continue;
    const planned = edit.words.find((w) => Math.abs(w.start - out) < 0.002);
    assert.ok(planned, `word ${i} at ${out} is in the plan`);
    const back = map.toSource(out);
    assert.ok(Math.abs(back.t - t) <= FRAME * 1.25, `${back.t} vs ${t}`);
    checked += 1;
  }
  assert.ok(checked >= 3, `${checked} words checked`);
  const spans = map.spanToOutput(line.take, range.from + off, range.to + off);
  assert.ok(spans.length >= 1 && spans.every((s) => s.rate === 1.2));
  assert.ok(Math.abs(map.seconds - edit.seconds) < 0.001);
});

test('spanToOutput: each piece names the part (its index in output order) it comes from', () => {
  const map = timelineMap(SMALL);
  assert.deepEqual(map.spanToOutput('a', 1.5, 2.75).map((p) => p.part), [0, 1]);
  assert.deepEqual(map.spanToOutput('b', 5, 6).map((p) => p.part), [2]);
});
