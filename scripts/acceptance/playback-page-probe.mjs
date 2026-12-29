// v2.2 P05 Performance rule: the part of scripts/acceptance/playback-measure.mjs that runs INSIDE the Edit page.
// ONE self-contained function: the script sends its text to the page (String(pagePlaybackProbe)), so it may use nothing
// outside itself: the page's own `video`, a clock and timers are handed in (and are fakes in test/playback-page-probe.test.js).
//
// Why requestVideoFrameCallback and not `seeked`: `seeked` fires when the decoder has the frame, before the page has put
// it on the screen; the callback fires when a frame is handed to the compositor and says WHICH frame (mediaTime), so a
// seek lands only when the wanted frame (inside the tolerance) is the one shown, and a stale frame from before the seek
// cannot land it. The callback can come up to one display refresh (~16 ms) after the frame is ready, so the time is a
// little high, never low. `seeked` is timed too (seekedMs) to show what that event alone would have said.

export function pagePlaybackProbe({ video, now, later, cancel }) {
  const supported = Object.freeze({
    frameCallback: typeof video.requestVideoFrameCallback === 'function',
    quality: typeof video.getVideoPlaybackQuality === 'function',
  });
  const quality = () => {
    if (!supported.quality) return null;
    const q = video.getVideoPlaybackQuality();
    return { dropped: q.droppedVideoFrames, total: q.totalVideoFrames };
  };

  /** Move the playhead to `target` s; resolves { ok: true, ms, seekedMs } when that frame is shown, else { ok: false, reason, ... } after timeoutMs. */
  function seekTo(target, { toleranceS = 0.05, timeoutMs = 3000 } = {}) {
    if (!supported.frameCallback) return Promise.resolve({ ok: false, reason: 'unsupported' });
    return new Promise((resolve) => {
      let seekedMs = null;
      let done = false;
      let timer = null;
      const start = now();
      const onSeeked = () => { if (seekedMs === null) seekedMs = now() - start; };
      const finish = (result) => {
        if (done) return;
        done = true;
        cancel(timer);
        video.removeEventListener('seeked', onSeeked);
        resolve(result);
      };
      const onFrame = (_at, meta) => {
        if (done) return;
        if (Math.abs(meta.mediaTime - target) <= toleranceS) finish({ ok: true, ms: now() - start, seekedMs });
        else video.requestVideoFrameCallback(onFrame); // a frame of another time: keep waiting for the wanted one
      };
      timer = later(() => finish({ ok: false, reason: 'timeout', seekedMs }), timeoutMs);
      video.addEventListener('seeked', onSeeked);
      video.requestVideoFrameCallback(onFrame); // asked BEFORE the seek, so no shown frame can slip past
      video.currentTime = target;
    });
  }

  let run = null;

  /** Start counting a section run from the playhead as it is now: the frame counters' baseline, shown frames, and the player's own jumps. */
  function arm() {
    if (run) run.stop();
    const state = { startAt: video.currentTime, q0: quality(), presented: 0, skips: 0, firstAt: null, lastMedia: video.currentTime, goal: null, onDone: null, active: true };
    const onSeeking = () => { state.skips += 1; };
    const onFrame = (_at, meta) => {
      if (!state.active) return;
      state.presented += 1;
      if (state.firstAt === null) state.firstAt = now();
      state.lastMedia = meta.mediaTime;
      if (state.goal !== null && meta.mediaTime >= state.goal && state.onDone) state.onDone(true);
      else if (state.active) video.requestVideoFrameCallback(onFrame);
    };
    state.stop = () => { state.active = false; video.removeEventListener('seeking', onSeeking); };
    video.addEventListener('seeking', onSeeking);
    if (supported.frameCallback) video.requestVideoFrameCallback(onFrame);
    run = state;
  }

  /**
   * After arm() and after the video was started: resolves when the playhead has moved `seconds`, with the run's own numbers
   * (dropped/total are the change since arm(); left out when the browser has no counters); { ok: false, reason } if it
   * does not get there in timeoutMs or the video ends first. The video is paused at the end either way.
   */
  function finishSection({ seconds, timeoutMs = 30_000 }) {
    const state = run;
    if (!state || !supported.frameCallback) return Promise.resolve({ ok: false, reason: state ? 'unsupported' : 'not-armed' });
    return new Promise((resolve) => {
      let timer = null;
      const onEnded = () => end(false, 'ended-early');
      function end(reached, reason = 'timeout') {
        if (!state.active) return;
        cancel(timer);
        video.removeEventListener('ended', onEnded);
        video.pause();
        const q1 = quality();
        state.stop();
        run = null;
        if (!reached) { resolve({ ok: false, reason }); return; }
        resolve({
          ok: true,
          ...(state.q0 && q1 ? { dropped: q1.dropped - state.q0.dropped, total: q1.total - state.q0.total } : {}),
          presented: state.presented,
          mediaSeconds: state.lastMedia - state.startAt,
          wallMs: now() - state.firstAt,
          skips: state.skips,
        });
      }
      state.goal = state.startAt + seconds;
      state.onDone = end;
      timer = later(() => end(false), timeoutMs);
      video.addEventListener('ended', onEnded);
    });
  }

  return Object.freeze({ supported, seekTo, arm, finishSection });
}
