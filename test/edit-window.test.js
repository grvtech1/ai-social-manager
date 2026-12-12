// Editor 2c, "Preview this section" (src/edit/window.js): a few seconds of the joined clip, picked by output time and
// snapped to whole lines, and the plan cut down to them — the parts trimmed to exact frames, the words, lines, point
// starts and picture cuts moved onto the window's own clock. Checked on review 104's real plan (edit-plan.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tokensOf } from '../src/edit/tokens.js';
import { scriptLines } from '../src/edit/lines.js';
import { chooseStory } from '../src/edit/choose.js';
import { FPS } from '../src/edit/cut.js';
import { buildEdit } from '../src/edit/plan.js';
import { WINDOW, windowOf, sliceSegments, sliceEdit } from '../src/edit/window.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104.json', import.meta.url), 'utf8'));
const LV = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-104-levels.json', import.meta.url), 'utf8'));
const levelsOf = (take) => Float64Array.from(new Int8Array(Buffer.from(LV.takes[take], 'base64')));

function edit104(opts = {}) {
  const lines = scriptLines({ scenes: FX.scenes });
  const words = Object.fromEntries(FX.takes.map((t) => [t.id, t.words.map((w) => ({ text: tokensOf(w.w).join(' '), start: w.s, end: w.e }))]));
  const story = chooseStory(lines, FX.takes.map((t) => ({ id: t.id, words: words[t.id].flatMap((w) => tokensOf(w.text).map((tk) => ({ t: tk, s: w.start, e: w.end }))) })));
  const modes = Object.fromEntries(FX.scenes.map((s) => [s.id, ['hook', 'access'].includes(s.id) ? 'face' : 'broll']));
  const takes = Object.fromEntries(FX.takes.map((t) => [t.id, { words: words[t.id], offset: LV.offsets[t.id], levels: levelsOf(t.id) }]));
  return buildEdit({ plan: story, takes, modeOfScene: (id) => modes[id], sceneOrder: FX.scenes.map((s) => s.id), ...opts });
}

const totalFrames = (segs) => segs.reduce((t, s) => t + s.frames, 0);

test('golden: a window over the whole clip is the whole plan, at 1x and at a faster pace', () => {
  for (const speed of [1, 1.04]) {
    const edit = edit104({ speed });
    const all = { f0: 0, f1: totalFrames(edit.segments) };
    const part = sliceEdit(edit, all);
    assert.deepEqual(part.segments, edit.segments, `segments at ${speed}x`);
    assert.deepEqual(part.words, edit.words, `words at ${speed}x`);
    assert.deepEqual(part.lines, edit.lines, `lines at ${speed}x`);
    assert.deepEqual(part.markers, edit.markers, `markers at ${speed}x`);
    assert.deepEqual(part.cuts, edit.cuts, `cuts at ${speed}x`);
    assert.equal(part.seconds, edit.seconds);
    assert.equal(part.speed, edit.speed);
  }
});

test('windowOf: starts at the line the hint falls in, whole lines only, never longer than asked when the lines allow', () => {
  const edit = edit104();
  for (const from of [0, 3.2, 11, 20]) {
    const win = windowOf(edit, from, 8);
    assert.ok(Number.isInteger(win.f0) && Number.isInteger(win.f1) && win.f1 > win.f0, JSON.stringify(win));
    assert.equal(win.start, Math.round((win.f0 / FPS) * 1000) / 1000);
    assert.equal(win.seconds, Math.round(((win.f1 - win.f0) / FPS) * 1000) / 1000);
    const inside = edit.lines.filter((l) => win.lineIds.includes(l.id));
    assert.ok(inside.length >= 1);
    // Whole lines: every chosen line is inside the window, and no other line is cut by its edges.
    for (const l of inside) assert.ok(l.start >= win.start - 1e-6 && l.end <= win.end + 1e-6, `${l.id} inside ${win.start}-${win.end}`);
    for (const l of edit.lines.filter((x) => !win.lineIds.includes(x.id))) assert.ok(l.end <= win.start + 1e-6 || l.start >= win.end - 1e-6, `${l.id} not cut by the window`);
    if (inside.length > 1) assert.ok(win.seconds <= 8 + 1e-6, `at most 8 s: ${win.seconds}`);
    // The line the hint falls in (or the next one) opens the window, unless the clip ran out of lines after it.
    const hinted = edit.lines.find((l) => l.end > from) ?? edit.lines.at(-1);
    assert.ok(win.lineIds.includes(hinted.id), `${hinted.id} in the window from ${from}`);
  }
});

test('windowOf: the length is held to 5-10 s; near the end the window reaches back for earlier lines', () => {
  const edit = edit104();
  const short = windowOf(edit, 0, 1);
  const long = windowOf(edit, 0, 60);
  assert.ok(long.seconds <= WINDOW.max + 1e-6 || long.lineIds.length === 1, `long ${long.seconds}`);
  assert.ok(short.lineIds.length >= 1);
  // Six 2-second lines with 0.4 s between them (15 s): a hint past the end takes the last line and reaches back.
  const lines = Array.from({ length: 6 }, (_, k) => ({ id: `p:${k + 1}`, sceneId: 'p', text: 'x', start: 0.5 + k * 2.4, end: 2.5 + k * 2.4 }));
  const small = { lines, segments: [{ takeId: 't', in: 0, out: 15, f0: 0, f1: 450, frames: 450 }], words: [], markers: [], seconds: 15 };
  const end = windowOf(small, 15, 8);
  assert.equal(end.lineIds.at(-1), 'p:6', 'the last line');
  assert.deepEqual(end.lineIds, ['p:4', 'p:5', 'p:6'], 'earlier lines fill the window');
  assert.equal(end.f1, 441, '0.2 s after the last word (14.5 s), inside the clip');
  assert.equal(end.f0, Math.round((7.7 - 0.2) * FPS), '0.2 s before p:4 (7.7 s)');
  assert.ok(end.seconds <= 8 && end.seconds >= WINDOW.min, `${end.seconds}`);
  // Mid-clip: forward only, from the line the hint falls in.
  assert.deepEqual(windowOf(small, 3, 8).lineIds, ['p:2', 'p:3', 'p:4']);
});

test('windowOf: a clip with no lines, or a hint that is not a number, is refused in plain words', () => {
  assert.throws(() => windowOf({ lines: [], segments: [], seconds: 0 }, 0, 8), /no line/i);
  assert.throws(() => windowOf(edit104(), Number.NaN, 8), /start/i);
  assert.throws(() => windowOf(edit104(), -1, 8), /start/i);
});

test('sliceSegments: the first and last parts trimmed to exact frames; the window frame count adds up', () => {
  for (const speed of [1, 1.04]) {
    const edit = edit104({ speed });
    const win = windowOf(edit, 7, 8);
    const segs = sliceSegments(edit.segments, win.f0, win.f1, edit.speed);
    assert.equal(totalFrames(segs), win.f1 - win.f0, `frames at ${speed}x`);
    for (const s of segs) {
      assert.ok(Number.isInteger(s.f0) && Number.isInteger(s.f1) && s.f1 > s.f0 && s.frames >= 1);
      assert.equal(s.in, s.f0 / FPS);
      assert.equal(s.out, s.f1 / FPS);
      if (speed === 1) assert.equal(s.frames, s.f1 - s.f0, 'at 1x a part keeps its frames');
      else assert.ok(Math.abs(s.frames - (s.f1 - s.f0) / speed) <= 1, 'its frames over the pace');
      const from = edit.segments.find((x) => x.takeId === s.takeId && x.f0 <= s.f0 && x.f1 >= s.f1);
      assert.ok(from, 'inside one part of the plan');
    }
  }
});

test('sliceSegments: a window inside one part; a window that misses every part is empty', () => {
  const segs = [{ takeId: 'a', in: 1, out: 3, f0: 30, f1: 90, frames: 60, lineId: 'x:1', sceneId: 'x' }];
  const one = sliceSegments(segs, 10, 40);
  assert.deepEqual(one, [{ takeId: 'a', in: 40 / FPS, out: 70 / FPS, f0: 40, f1: 70, frames: 30, lineId: 'x:1', sceneId: 'x' }]);
  assert.deepEqual(sliceSegments(segs, 60, 90), []);
  assert.deepEqual(segs[0].f0, 30, 'the plan is not changed');
});

test('sliceEdit: words, lines, point starts and cuts move onto the window clock; nothing outside it stays', () => {
  const edit = edit104();
  const win = windowOf(edit, 9, 8);
  const part = sliceEdit(edit, win);
  const t0 = win.f0 / FPS;
  assert.deepEqual(part.lines.map((l) => l.id), win.lineIds);
  for (const w of part.words) assert.ok(w.start >= 0 && w.end <= part.seconds + 1e-6 && w.end >= w.start);
  const inWindow = edit.words.filter((w) => w.start >= t0 - 1e-6 && w.start < win.f1 / FPS);
  assert.equal(part.words.length, inWindow.length);
  part.words.forEach((w, i) => assert.ok(Math.abs(w.start + t0 - inWindow[i].start) < 0.002, `word ${w.text}`));
  for (const m of part.markers) assert.ok(m > 0 && m < part.seconds);
  for (const c of part.cuts) assert.ok(c > 0 && c < part.seconds);
  assert.equal(part.cuts.length, part.segments.length - 1);
  assert.equal(part.seconds, Math.round((totalFrames(part.segments) / FPS) * 1000) / 1000);
});
