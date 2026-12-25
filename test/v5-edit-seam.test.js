// UI3 step 8 S3: how far past a cut seam the player plays before it jumps. The player checks once per animation frame (edit.player.js), so the overshoot can be at most
// one frame of video time. This measures it on a stand-in clock (real player code, fake <video> and frames) over many starting phases, at 60 and 30 frames a second and
// at the rates a sped part plays at. The plan's limit is 40 ms; requestVideoFrameCallback is added only if this (or the real-browser measure in
// test/v5-edit-instant-browser.test.js) goes over it. A real browser adds seek latency that this clock does not have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer } from '../public/v5/features/edit/edit.player.js';

/** The kept stretches as playSpans makes them: a rate only when it is not 1. */
const spansAt = (rate) => Object.freeze([{ from: 0, to: 2 }, { from: 2.5, to: 5 }].map((s) => Object.freeze(rate === 1 ? s : { ...s, rate })));

/** Plays across the seam at SPANS[0].to; returns the video time past the seam at the frame that jumps, in seconds. */
function overshoot({ frameSeconds, rate, phase }) {
  const SPANS = spansAt(rate);
  const listeners = {};
  const video = {
    paused: true, currentTime: 0, playbackRate: rate,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    pause() { video.paused = true; listeners.pause?.(); },
  };
  let frame = null;
  const frames = { requestAnimationFrame: (fn) => { frame = fn; return 1; }, cancelAnimationFrame: () => { frame = null; } };
  createPlayer({ video, spans: () => SPANS, onTime() {}, onState() {}, signal: undefined, frames });
  video.currentTime = 2 - 0.5 - phase * rate; // starts a little before the seam, at a phase of the frame
  video.paused = false;
  listeners.play();
  let past = null;
  for (let i = 0; i < 200 && past === null; i += 1) {
    video.currentTime += frameSeconds * video.playbackRate; // the video moves one frame, then the page gets its frame
    const before = video.currentTime;
    const run = frame; frame = null;
    run();
    if (video.currentTime >= 2.5 - 1e-9) past = before - SPANS[0].to; // the player jumped to the next span
  }
  return past;
}

function worst(frameSeconds, rate) {
  let max = 0;
  for (let k = 0; k < 200; k += 1) max = Math.max(max, overshoot({ frameSeconds, rate, phase: (k / 200) * frameSeconds }));
  return max;
}

test('at 60 frames a second the player is never more than one frame past a cut seam, at any rate a part plays at (limit 40 ms)', () => {
  for (const rate of [1, 1.1, 1.25]) {
    const max = worst(1 / 60, rate);
    assert.ok(max > 0, 'the seam was crossed');
    assert.ok(max <= 0.04, `rate ${rate}: ${Math.round(max * 1000)} ms`);
  }
});

test('at 30 frames a second (a throttled tab) normal speed is still inside the limit', () => {
  const max = worst(1 / 30, 1);
  assert.ok(max <= 0.04, `${Math.round(max * 1000)} ms`);
});

test('the overshoot is the frame step times the rate, so a faster part is measured honestly (so the limit would be passed at 30 fps and 1.25x)', () => {
  const slow = worst(1 / 30, 1.25);
  assert.ok(slow > 0.04 && slow < 0.045, `${Math.round(slow * 1000)} ms: over 40, but that needs a throttled tab and a sped part together`);
});
