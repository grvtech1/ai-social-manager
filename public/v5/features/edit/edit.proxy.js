// Editor phase 2b (12 Dec night): the Edit screen plays the take's light copy (src/media/take-proxy.js) as soon as it is
// made, because his phone's originals seek slowly (one key frame every ~8.3 s). Browser only, no strings: he sees the same
// video, only seeking is quicker. The copy keeps the take's frame times, so the playhead stays where it was.
import { ownFile } from '../../core/own-path.js';

/**
 * Ask the server for a take's copy (`ask(takeId)` -> { state, url? }) and call `use(url)` once it is ready. While it is
 * being made, asks again every `every` ms, at most `tries` times; a short disk, a failure or an error just stops (the
 * original keeps playing). Nothing after `signal` aborts.
 */
export function watchProxy({ takeId, ask, use, signal, every = 4000, tries = 150, timers = globalThis }) {
  let left = tries;
  const step = () => {
    if (signal?.aborted) return;
    left -= 1;
    Promise.resolve().then(() => ask(takeId)).then((r) => {
      if (signal?.aborted) return;
      if (r?.state === 'ready' && ownFile(r.url)) use(r.url);
      else if (r?.state === 'making' && left > 0) timers.setTimeout(step, every);
    }).catch(() => {});
  };
  step();
}

/**
 * Load `url` and come back to `t`, unless he moved the playhead himself meanwhile (a word clicked, Play pressed).
 * `onError` runs if the file cannot be played.
 */
function loadAt(video, url, t, signal, onError = null) {
  let moved = false;
  const once = { once: true, signal };
  video.addEventListener('seeking', () => { moved = true; }, once);
  video.addEventListener('loadedmetadata', () => { if (!moved && t > 0 && video.currentTime < 0.01) video.currentTime = t; }, once);
  if (onError) video.addEventListener('error', onError, once);
  video.src = url;
}

/**
 * Put `url` in the player at the same time; a playing video is not interrupted (the swap waits for its pause). If the
 * copy cannot be played (removed from the cache meanwhile), the original comes back at the same time.
 */
export function swapSource(video, url, signal) {
  const go = () => {
    if (signal?.aborted) return;
    const original = video.src;
    const t = video.currentTime;
    loadAt(video, url, t, signal, () => { if (!signal?.aborted) loadAt(video, original, video.currentTime > 0 ? video.currentTime : t, signal); });
  };
  if (video.paused) go();
  else video.addEventListener('pause', go, { once: true, signal });
}
