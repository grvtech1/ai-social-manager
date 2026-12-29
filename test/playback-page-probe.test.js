// v2.2 P05 Performance rule: the page-side probe of scripts/acceptance/playback-measure.mjs, run here against a fake
// <video> and a virtual clock (no browser, no timers of the real clock). It times a seek until the wanted frame is
// SHOWN (requestVideoFrameCallback with the frame's mediaTime), not until `seeked`, and counts a section run's dropped
// frames from getVideoPlaybackQuality deltas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pagePlaybackProbe } from '../scripts/acceptance/playback-page-probe.mjs';

/** A virtual clock: timers and frames run in time order when run() is called. */
function world() {
  let clock = 0;
  let seq = 0;
  const queue = [];
  const api = {
    now: () => clock,
    later(fn, ms) { const id = (seq += 1); queue.push({ at: clock + ms, id, fn }); return id; },
    cancel(id) { const i = queue.findIndex((q) => q.id === id); if (i >= 0) queue.splice(i, 1); },
    /** Runs everything due until the queue is empty or `until` ms (virtual) have passed. */
    async run(until = 60_000) {
      for (let guard = 0; guard < 100_000 && queue.length; guard += 1) {
        queue.sort((a, b) => a.at - b.at || a.id - b.id);
        if (queue[0].at > until) break;
        const next = queue.shift();
        clock = Math.max(clock, next.at);
        next.fn();
        await Promise.resolve();
      }
    },
  };
  return api;
}

/** A fake <video>: a seek shows `frameAt(target)` after `frameDelay` ms and fires `seeked` after `seekDelay` ms. */
function fakeVideo(w, { seekDelay = 5, frameDelay = 20, frameAt = (t) => t, frames = null, quality = true, fps = 30, dropEvery = 0 } = {}) {
  const listeners = { seeked: new Set(), seeking: new Set() };
  const frameCallbacks = [];
  let time = 0;
  let playing = false;
  let shown = 0;
  let dropped = 0;
  const v = {
    seeking: false,
    ended: false,
    get currentTime() { return time; },
    set currentTime(t) {
      time = t;
      v.seeking = true;
      for (const f of listeners.seeking) f();
      w.later(() => { v.seeking = false; for (const f of listeners.seeked) f(); }, seekDelay);
      const shownAfter = frames ? frames(t) : Number.isFinite(frameDelay) ? [{ at: frameDelay, mediaTime: frameAt(t) }] : [];
      for (const f of shownAfter) w.later(() => deliver(f.mediaTime), f.at);
    },
    addEventListener(name, fn) { listeners[name]?.add(fn); },
    removeEventListener(name, fn) { listeners[name]?.delete(fn); },
    requestVideoFrameCallback(fn) { frameCallbacks.push(fn); return frameCallbacks.length; },
    pause() { playing = false; },
    play() { playing = true; tick(); return Promise.resolve(); },
  };
  if (quality) v.getVideoPlaybackQuality = () => ({ droppedVideoFrames: dropped, totalVideoFrames: shown });
  function deliver(mediaTime) {
    const due = frameCallbacks.splice(0);
    for (const fn of due) fn(w.now(), { mediaTime, presentedFrames: shown });
  }
  function tick() {
    if (!playing) return;
    w.later(() => {
      if (!playing) return;
      time += 1 / fps;
      shown += 1;
      if (dropEvery && shown % dropEvery === 0) dropped += 1;
      deliver(time);
      tick();
    }, 1000 / fps);
  }
  return v;
}

const probeOf = (w, v) => pagePlaybackProbe({ video: v, now: w.now, later: w.later, cancel: w.cancel });

test('a seek is timed until the wanted frame is shown, not until `seeked` (which fires first)', async () => {
  const w = world();
  const v = fakeVideo(w, { seekDelay: 5, frameDelay: 40 });
  const probe = probeOf(w, v);
  const pending = probe.seekTo(12.5, { toleranceS: 0.05, timeoutMs: 3000 });
  await w.run();
  const r = await pending;
  assert.equal(r.ok, true);
  assert.equal(r.ms, 40);
  assert.equal(r.seekedMs, 5);
  assert.equal(v.currentTime, 12.5);
});

test('a frame of another time (the one shown before the seek) does not count: the probe waits for the wanted one', async () => {
  const w = world();
  const v = fakeVideo(w, { frames: (t) => [{ at: 10, mediaTime: 3 }, { at: 30, mediaTime: t }] });
  const pending = probeOf(w, v).seekTo(20, { toleranceS: 0.05, timeoutMs: 3000 });
  await w.run();
  const r = await pending;
  assert.equal(r.ok, true);
  assert.equal(r.ms, 30); // not 10: the stale frame did not land it
});

test('a frame within the tolerance of the wanted time lands the seek (the frame before it is a frame early)', async () => {
  const w = world();
  const v = fakeVideo(w, { frameAt: (t) => t - 0.03 });
  const pending = probeOf(w, v).seekTo(8, { toleranceS: 0.05, timeoutMs: 3000 });
  await w.run();
  assert.equal((await pending).ok, true);
});

test('a seek that never shows its frame ends as a timeout (not a hang) with the `seeked` time kept', async () => {
  const w = world();
  const v = fakeVideo(w, { seekDelay: 7, frameDelay: Number.POSITIVE_INFINITY });
  const pending = probeOf(w, v).seekTo(5, { toleranceS: 0.05, timeoutMs: 1500 });
  await w.run();
  const r = await pending;
  assert.deepEqual(r, { ok: false, reason: 'timeout', seekedMs: 7 });
  assert.equal(w.now(), 1500);
});

test('a browser without requestVideoFrameCallback is an explicit "unsupported", not a number', async () => {
  const w = world();
  const v = fakeVideo(w);
  delete v.requestVideoFrameCallback;
  const probe = probeOf(w, v);
  assert.equal(probe.supported.frameCallback, false);
  assert.deepEqual(await probe.seekTo(3, { toleranceS: 0.05, timeoutMs: 100 }), { ok: false, reason: 'unsupported' });
});

test('50 seeks one after the other each land and each timer is cleared (nothing is left waiting)', async () => {
  const w = world();
  const v = fakeVideo(w, { frameDelay: 15 });
  const probe = probeOf(w, v);
  const out = [];
  const drive = (async () => {
    for (let i = 0; i < 50; i += 1) out.push(await probe.seekTo(1 + i, { toleranceS: 0.05, timeoutMs: 3000 }));
  })();
  await w.run();
  await drive;
  assert.equal(out.length, 50);
  assert.ok(out.every((r) => r.ok && r.ms === 15));
  const before = w.now();
  await w.run(); // the 3 s timers were cancelled: the clock does not jump to them
  assert.equal(w.now(), before);
});

test('a section run reports the dropped and total frames of THIS run (deltas) and the frames shown', async () => {
  const w = world();
  const v = fakeVideo(w, { dropEvery: 10 });
  const probe = probeOf(w, v);
  v.currentTime = 4; // before the run: not counted
  await w.run(100);
  v.play(); // 1 s of play before arming: its frames and drops are not this run's
  await w.run(w.now() + 1000);
  probe.arm();
  const pending = probe.finishSection({ from: 4, seconds: 3, timeoutMs: 20_000 });
  await w.run(w.now() + 10_000);
  const r = await pending;
  assert.equal(r.ok, true);
  assert.ok(r.mediaSeconds >= 3 - 0.05 && r.mediaSeconds < 3.2, `media seconds ${r.mediaSeconds}`);
  assert.ok(r.total >= 85 && r.total <= 95, `frames ${r.total}`);
  assert.ok(Math.abs(r.dropped - r.total / 10) <= 1, `dropped ${r.dropped} of ${r.total}`); // one in ten, only inside the run
  assert.ok(r.presented >= 85, `presented ${r.presented}`);
  assert.equal(r.skips, 0);
  assert.ok(r.wallMs >= 2800 && r.wallMs <= 3400, `wall ${r.wallMs}`);
});

test('a section run that never reaches its end is a timeout, and the video is paused', async () => {
  const w = world();
  const v = fakeVideo(w);
  const probe = probeOf(w, v);
  v.currentTime = 0;
  await w.run(100);
  probe.arm(); // nothing plays
  const pending = probe.finishSection({ from: 0, seconds: 10, timeoutMs: 2000 });
  await w.run(w.now() + 5000);
  assert.deepEqual(await pending, { ok: false, reason: 'timeout' });
});

test('a browser without getVideoPlaybackQuality still returns the run, with no counters (the statistics call it unsupported)', async () => {
  const w = world();
  const v = fakeVideo(w, { quality: false });
  const probe = probeOf(w, v);
  assert.equal(probe.supported.quality, false);
  v.currentTime = 0;
  await w.run(100);
  probe.arm();
  v.play();
  const pending = probe.finishSection({ from: 0, seconds: 1, timeoutMs: 5000 });
  await w.run(w.now() + 5000);
  const r = await pending;
  assert.equal(r.ok, true);
  assert.equal(r.dropped, undefined);
  assert.equal(r.total, undefined);
  assert.ok(r.presented > 20);
});

test('player jumps inside a run (seeking events) are counted as skips', async () => {
  const w = world();
  const v = fakeVideo(w);
  const probe = probeOf(w, v);
  v.currentTime = 0;
  await w.run(100);
  probe.arm();
  v.play();
  w.later(() => { v.currentTime = v.currentTime + 0.5; }, 300); // the player skips a cut
  const pending = probe.finishSection({ from: 0, seconds: 2, timeoutMs: 8000 });
  await w.run(w.now() + 8000);
  const r = await pending;
  assert.equal(r.ok, true);
  assert.equal(r.skips, 1);
});

test('the probe is one self-contained function: it can be sent to a page as text', () => {
  const text = String(pagePlaybackProbe);
  assert.match(text, /^function|^\(?\{?/);
  // evaluating its text with only its own arguments must work (no import or module name is used inside)
  const rebuilt = new Function(`return (${text})`)();
  const w = world();
  assert.equal(typeof rebuilt({ video: fakeVideo(w), now: w.now, later: w.later, cancel: w.cancel }).seekTo, 'function');
});
