// Editor phase 2b (12 Dec night): the Edit screen plays the take's light copy (src/media/take-proxy.js) as soon as it is
// made, because his phone's originals seek slowly (one key frame every ~8.3 s). Browser only, no strings: he sees the same
// video, only seeking is quicker. The copy keeps the take's frame times, so the playhead stays where it was.
import { ownFile } from '../../core/own-path.js';

/**
 * Ask the server for a take's copy (`ask(takeId)` -> { state, url? }) and call `use(url)` once it is ready. While it is
 * being made, asks again every `every` ms, at most `tries` times; a short disk, a failure or an error just stops (the
 * original keeps playing). Nothing after `signal` aborts.
 */
export function watchProxy({ takeId, ask, use, signal, every = 4000, tries = 60, timers = globalThis }) {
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

/** Put `url` in the player at the same time; a playing video is not interrupted (the swap waits for its pause). */
export function swapSource(video, url, signal) {
  const go = () => {
    if (signal?.aborted) return;
    const t = video.currentTime;
    video.addEventListener('loadedmetadata', () => { if (t > 0) video.currentTime = t; }, { once: true, signal });
    video.src = url;
  };
  if (video.paused) go();
  else video.addEventListener('pause', go, { once: true, signal });
}
