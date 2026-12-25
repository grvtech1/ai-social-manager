// UI3 step 6: the prompter's loop with a fake scroll box and a hand-driven frame clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrompterRun } from '../public/v5/features/record/prompter.run.js';
import { SPEEDS } from '../public/v5/features/record/prompter.model.js';

function rig({ reduced = false, height = 2000 } = {}) {
  const box = { scrollTop: 0, scrollHeight: height + 500, clientHeight: 500 };
  let time = 0;
  const frames = [];
  const changes = [];
  const run = createPrompterRun({ box: () => box, raf: (fn) => { frames.push(fn); return frames.length; }, caf: () => { frames.length = 0; }, now: () => time, reduced, onChange: (s) => changes.push(s) });
  const frame = (ms) => { time += ms; const fn = frames.shift(); fn?.(time); };
  return { box, run, frame, frames, changes, at: (t) => { time = t; } };
}

test('Start moves the box a little each frame, by time not by frame count', () => {
  const r = rig();
  r.run.toggle();
  r.frame(16);
  r.frame(16);
  const per = (SPEEDS[2] * 32) / 1000;
  assert.ok(Math.abs(r.box.scrollTop - per) < 1e-9);
  assert.equal(r.run.state().running, true);
});

test('Pause stops asking for frames and keeps the place', () => {
  const r = rig();
  r.run.toggle();
  r.frame(16);
  r.run.toggle();
  assert.equal(r.frames.length, 0);
  const at = r.box.scrollTop;
  r.frame(500);
  assert.equal(r.box.scrollTop, at);
});

test('at the end it stops and tells the screen (so the end message and Start again appear)', () => {
  const r = rig({ height: 3 });
  r.run.toggle();
  for (let i = 0; i < 20; i += 1) r.frame(100);
  assert.equal(r.run.state().atEnd, true);
  assert.equal(r.run.state().running, false);
  assert.ok(r.changes.length >= 2);
  assert.equal(r.frames.length, 0, 'no frame is left running');
});

test('hand scrolling moves the place, and the loop carries on from there', () => {
  const r = rig();
  r.run.toggle();
  r.frame(16);
  r.box.scrollTop = 800;
  r.run.onScroll();
  r.frame(16);
  assert.ok(r.box.scrollTop > 800 && r.box.scrollTop < 802);
});

test('with less motion Start does nothing; the page buttons move the box', () => {
  const r = rig({ reduced: true });
  r.run.toggle();
  assert.equal(r.frames.length, 0);
  r.run.page(1);
  assert.equal(r.box.scrollTop, 400);
  r.run.page(-1);
  assert.equal(r.box.scrollTop, 0);
});

test('the speed and the mirror change the state; Back to the top rewinds', () => {
  const r = rig();
  r.run.faster();
  assert.equal(r.run.state().speed, 3);
  r.run.slower();
  r.run.slower();
  assert.equal(r.run.state().speed, 1);
  r.run.mirror();
  assert.equal(r.run.state().mirror, true);
  r.box.scrollTop = 700;
  r.run.onScroll();
  r.run.top();
  assert.equal(r.box.scrollTop, 0);
});

test('stop() cancels the frame when the screen is left', () => {
  const r = rig();
  r.run.toggle();
  r.run.stop();
  assert.equal(r.frames.length, 0);
});

test('stop() also pauses: back in the prompter it does not look running while standing still', () => {
  const r = rig();
  r.run.toggle();
  assert.equal(r.run.state().running, true);
  r.run.stop();
  assert.equal(r.run.state().running, false);
  assert.equal(r.changes.at(-1).running, false, 'the screen is told');
  r.run.toggle();
  assert.equal(r.run.state().running, true, 'one press starts it again');
  assert.equal(r.frames.length, 1);
});
