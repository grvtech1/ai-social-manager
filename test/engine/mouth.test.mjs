// mouth gates: 3 states + oo on a real F cue, every state >= 4 frames (0.133 s >= 0.12 s), <= 6 changes per second, pauses closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildRuns, runsToFrames, gateFrames, framesFromJson, STATE_IDX } from '../../src/reels/engine/lib/mouth.mjs';
import { HERE } from './helpers.mjs';

// a nasty cue list: 40 ms flaps of every Rhubarb shape, short F, short X inside speech, then a real pause and a real oo
function nastyCues() {
  const shapes = 'ABCDEFGHX'.split(''), cues = []; let t = 0;
  for (let i = 0; i < 90; i++) { cues.push({ start: t, end: t + 0.04, value: shapes[i % 9] }); t += 0.04; }
  cues.push({ start: t, end: t + 0.5, value: 'X' }); t += 0.5;
  cues.push({ start: t, end: t + 0.3, value: 'F' }); t += 0.3;
  cues.push({ start: t, end: t + 0.6, value: 'B' }); t += 0.6;
  return { cues, end: t };
}

test('rapid Rhubarb flapping collapses to a schedule that passes the gate', () => {
  const { cues, end } = nastyCues(), fps = 30, n = Math.ceil(end * fps);
  const frames = runsToFrames(buildRuns(cues, { fps, nFrames: n, stressed: () => true }));
  const g = gateFrames(frames, { fps, cues });
  assert.equal(frames.length, n);
  assert.ok(g.ok, JSON.stringify(g));
  assert.ok(g.minRunS >= 0.12, `min hold ${g.minRunS}`);
  assert.ok(g.maxChangesPerS <= 6, `changes/s ${g.maxChangesPerS}`);
  assert.ok(new Set(frames).size <= 4 && [...new Set(frames)].every((v) => [0, 2, 4, 6].includes(v)), 'only closed/small/wide/oo');
});

test('E, G, H and short F never survive; the real 0.3 s F becomes oo; the 0.5 s pause is closed', () => {
  const { cues, end } = nastyCues(), fps = 30;
  const frames = runsToFrames(buildRuns(cues, { fps, nFrames: Math.ceil(end * fps), stressed: () => false }));
  const at = (t) => frames[Math.round(t * fps)];
  assert.equal(at(3.6 + 0.25), STATE_IDX.closed, 'pause');
  assert.equal(at(3.6 + 0.5 + 0.15), STATE_IDX.oo, 'real oo');
  assert.ok(!frames.slice(0, 90).includes(STATE_IDX.wide), 'no wide when nothing is stressed');
});

test('wide next to closed is separated by a small block', () => {
  const cues = [{ start: 0, end: 0.5, value: 'X' }, { start: 0.5, end: 1.0, value: 'D' }, { start: 1.0, end: 1.5, value: 'X' }];
  const frames = runsToFrames(buildRuns(cues, { fps: 30, nFrames: 45, stressed: () => true }));
  const g = gateFrames(frames, { fps: 30, cues });
  assert.equal(g.wideClosedJumps, 0, JSON.stringify(g));
  assert.ok(frames.includes(STATE_IDX.wide) && frames.includes(STATE_IDX.small));
});

test('the gate rejects a bad schedule (flicker, a 2-frame state, an E shape)', () => {
  const flick = Array.from({ length: 60 }, (_, i) => (i % 2 ? 2 : 0));
  assert.equal(gateFrames(flick, { fps: 30 }).ok, false);
  const short = [...Array(20).fill(2), 4, 4, ...Array(20).fill(2)];
  assert.match(gateFrames(short, { fps: 30 }).errors.join(' '), /held 0\.067/);
  assert.match(gateFrames([...Array(10).fill(2), ...Array(10).fill(5)], { fps: 30 }).errors.join(' '), /outside/);
});

test('the generated schedule on disk (runner/out/mouth.json), when present, passes the gate', { skip: !fs.existsSync(path.join(HERE, '..', '..', 'src', 'reels', 'engine', 'out', 'mouth.json')) }, () => {
  const j = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'src', 'reels', 'engine', 'out', 'mouth.json'), 'utf8'));
  const g = gateFrames(framesFromJson(j), { fps: j.fps });
  assert.ok(g.ok, JSON.stringify(g));
});
