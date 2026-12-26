// "Play it" at a check: the video starts half a second before the place and stops by itself after two seconds. Browser only.
// The stop belongs to that one press: when he pauses, moves the video himself or presses another button, it plays on as he left it.
const LEAD_S = 0.5;
const PLAY_S = 2;
const NEAR_S = 0.3; // right after the jump the video may stand this far from where it was sent
const TIMERS = Object.freeze({ set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle) });

/** find() = the page's player right now, or null (a page is drawn again while it is open). Returns { play(second), forget() }. */
export function createJump({ find, timers = TIMERS }) {
  let clip = null; // { video, until, listening } of the press that plays now
  let timer = null;

  function forget() {
    timers.clear(timer);
    clip?.listening.abort();
    clip = null;
  }

  /** Asked again on every step of the player, so a video that had to load, or plays faster, still gets its two seconds. */
  function watch() {
    timers.clear(timer);
    if (!clip || clip.video.paused) return;
    const { video, until } = clip;
    const left = until - video.currentTime;
    if (left > 0) { timer = timers.set(watch, (left * 1000) / video.playbackRate); return; }
    forget();
    video.pause();
  }

  function play(second) {
    const video = find();
    if (!video || video.hidden || !Number.isFinite(second) || second < 0) return;
    forget();
    const from = Math.max(0, second - LEAD_S);
    const listening = new AbortController();
    const on = (names, fn) => names.forEach((name) => video.addEventListener(name, fn, { signal: listening.signal }));
    clip = { video, until: from + PLAY_S, listening };
    on(['playing', 'seeked', 'timeupdate', 'ratechange'], watch);
    on(['pause'], forget);
    on(['seeking'], () => { if (Math.abs(video.currentTime - from) > NEAR_S) forget(); });
    video.currentTime = from;
    video.scrollIntoView({ block: 'nearest' });
    video.play()?.catch?.(forget); // a refused play leaves the video paused at that moment
  }

  return Object.freeze({ play, forget });
}
