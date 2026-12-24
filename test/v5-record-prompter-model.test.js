// UI3 step 6: the scrolling prompter's rules: speed steps, smooth movement by elapsed time, pause, mirror, the end, and less motion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SPEEDS, DEFAULT_SPEED, MAX_DT_MS, prompterStart, toggle, faster, slower, tick, pageBy, toggleMirror, restart, scrollTo } from '../public/v5/features/record/prompter.model.js';

const frozen = (s) => assert.ok(Object.isFrozen(s), 'a new frozen state each time');

test('it starts paused at the top, on the middle speed, not mirrored', () => {
  const s = prompterStart({ reduced: false });
  assert.deepEqual({ running: s.running, pos: s.pos, speed: s.speed, mirror: s.mirror, atEnd: s.atEnd }, { running: false, pos: 0, speed: DEFAULT_SPEED, mirror: false, atEnd: false });
  frozen(s);
});

test('start and pause toggle without changing the old state', () => {
  const a = prompterStart({ reduced: false });
  const b = toggle(a);
  assert.equal(b.running, true);
  assert.equal(a.running, false);
  assert.equal(toggle(b).running, false);
  frozen(b);
});

test('time moves the text by speed x seconds, smoothly (fractions are kept)', () => {
  let s = toggle(prompterStart({ reduced: false }));
  const pxPerS = SPEEDS[s.speed];
  s = tick(s, 16, 5000);
  assert.ok(Math.abs(s.pos - (pxPerS * 16) / 1000) < 1e-9);
  assert.ok(s.pos > 0 && s.pos < 1.5, 'less than one pixel per frame at a slow speed: kept as a fraction');
});

test('a paused prompter does not move; a long gap (a hidden tab) moves it only by one short step', () => {
  const paused = prompterStart({ reduced: false });
  assert.equal(tick(paused, 500, 5000).pos, 0);
  const running = toggle(paused);
  const jumped = tick(running, 60_000, 100_000);
  assert.ok(Math.abs(jumped.pos - (SPEEDS[running.speed] * MAX_DT_MS) / 1000) < 1e-9);
});

test('it stops at the end and says so; Start again begins from the top', () => {
  let s = toggle(prompterStart({ reduced: false }));
  s = tick({ ...s, pos: 99.9 }, 100, 100);
  assert.equal(s.pos, 100);
  assert.equal(s.atEnd, true);
  assert.equal(s.running, false);
  const again = toggle(s);
  assert.equal(again.pos, 0);
  assert.equal(again.running, true);
  assert.equal(again.atEnd, false);
});

test('a script that fits the screen is at its end at once', () => {
  const s = tick(toggle(prompterStart({ reduced: false })), 16, 0);
  assert.equal(s.atEnd, true);
  assert.equal(s.running, false);
});

test('speed steps stay inside the list', () => {
  let s = prompterStart({ reduced: false });
  for (let i = 0; i < 20; i += 1) s = faster(s);
  assert.equal(s.speed, SPEEDS.length - 1);
  for (let i = 0; i < 20; i += 1) s = slower(s);
  assert.equal(s.speed, 0);
});

test('mirror toggles and does not move the text', () => {
  const s = toggleMirror(prompterStart({ reduced: false }));
  assert.equal(s.mirror, true);
  assert.equal(toggleMirror(s).mirror, false);
});

test('with less motion asked for it never scrolls by itself; the buttons move it by a page', () => {
  let s = prompterStart({ reduced: true });
  assert.equal(toggle(s).running, false, 'Start does nothing by itself');
  assert.equal(tick(s, 1000, 5000).pos, 0);
  s = pageBy(s, 1, { view: 400, max: 5000 });
  assert.equal(s.pos, 320);
  s = pageBy(s, -1, { view: 400, max: 5000 });
  assert.equal(s.pos, 0);
  s = pageBy(s, -1, { view: 400, max: 5000 });
  assert.equal(s.pos, 0, 'not above the top');
  s = scrollTo(s, 4900, 5000);
  s = pageBy(s, 1, { view: 400, max: 5000 });
  assert.equal(s.pos, 5000);
  assert.equal(s.atEnd, true);
});

test('restart goes back to the top and keeps speed and mirror', () => {
  let s = toggleMirror(faster(prompterStart({ reduced: false })));
  s = restart({ ...s, pos: 300 });
  assert.equal(s.pos, 0);
  assert.equal(s.speed, DEFAULT_SPEED + 1);
  assert.equal(s.mirror, true);
});

test('when he scrolls by hand the position follows, and the end is noticed', () => {
  const s = scrollTo(prompterStart({ reduced: false }), 250, 1000);
  assert.equal(s.pos, 250);
  assert.equal(s.atEnd, false);
  assert.equal(scrollTo(s, 5000, 1000).pos, 1000);
});
