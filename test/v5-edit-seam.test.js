// UI3 step 8 S3: where at a cut seam the player jumps. It looks once per animation frame (edit.player.js) and jumps 20 ms before the part ends (the join leaves 60 ms of
// quiet there), so it is hardly ever past the seam. This measures it on a stand-in clock (real player code, fake <video> and frames) over many starting phases, at 60 and
// 30 frames a second and at the rates a sped part plays at. The plan's limit is 40 ms; requestVideoFrameCallback is added only if this (or the real-browser measure in
// test/v5-edit-instant-browser.test.js) goes over it. A real browser adds seek latency that this clock does not have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer } from '../public/v5/features/edit/edit.player.js';

const partsAt = (rate) => Object.freeze([{ from: 0, to: 2 }, { from: 2.5, to: 5 }].map((p) => Object.freeze({ ...p, rate })));

/** Plays across the seam at PARTS[0].to; returns the video time past the seam at the frame that jumps, in seconds (below 0: before it). */
function overshoot({ frameSeconds, rate, phase }) {
  const PARTS = partsAt(rate);
  const listeners = {};
  const video = {
    paused: true, currentTime: 0, playbackRate: rate,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    pause() { video.paused = true; listeners.pause?.(); },
  };
  let frame = null;
  const frames = { requestAnimationFrame: (fn) => { frame = fn; return 1; }, cancelAnimationFrame: () => { frame = null; } };
  createPlayer({ video, parts: () => PARTS, onTime() {}, onState() {}, signal: undefined, frames });
  video.currentTime = 2 - 0.5 - phase * rate; // starts a little before the seam, at a phase of the frame
  video.paused = false;
  listeners.play();
  let past = null;
  for (let i = 0; i < 200 && past === null; i += 1) {
    video.currentTime += frameSeconds * video.playbackRate; // the video moves one frame, then the page gets its frame
    const before = video.currentTime;
    const run = frame; frame = null;
    run();
    if (video.currentTime >= 2.5 - 1e-9) past = before - PARTS[0].to; // the player jumped to the next part
  }
  return past;
}

/** The earliest and the latest of 200 jumps. */
function jumps(frameSeconds, rate) {
  const all = Array.from({ length: 200 }, (_, k) => overshoot({ frameSeconds, rate, phase: (k / 200) * frameSeconds }));
  return { first: Math.min(...all), last: Math.max(...all) };
}
const worst = (frameSeconds, rate) => jumps(frameSeconds, rate).last;

test('at 60 frames a second the player jumps in the last 20 ms before a cut seam, at any rate a part plays at: no word is swallowed, nothing of the cut is heard', () => {
  for (const rate of [1, 1.1, 1.25]) {
    const { first, last } = jumps(1 / 60, rate);
    assert.ok(first >= -0.0201, `rate ${rate}: ${Math.round(first * 1000)} ms`);
    assert.ok(last <= 0.001, `rate ${rate}: ${Math.round(last * 1000)} ms`);
  }
});

test('at 30 frames a second (a throttled tab) normal speed is still inside the limit', () => {
  const max = worst(1 / 30, 1);
  assert.ok(max > 0 && max <= 0.04, `${Math.round(max * 1000)} ms`);
});

test('the overshoot is the frame step times the rate less those 20 ms, so a faster part is measured honestly', () => {
  const slow = worst(1 / 30, 1.25);
  assert.ok(slow > 0.02 && slow < 0.0225, `${Math.round(slow * 1000)} ms`);
});
