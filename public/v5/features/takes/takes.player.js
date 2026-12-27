// The one video element of the Takes screen. It is moved into the open strip after each drawing (so a drawing does not stop
// it), and there is only one, so only one take plays at a time. It plays the take's light copy as soon as that is made.
// Browser only.
import { ownFile, ownPath } from '../../core/own-path.js';
import { fmt } from '../../strings/en.js';
import { TAKES } from '../../strings/en.takes.js';
import { swapSource, watchProxy } from '../edit/edit.proxy.js';

export function createTakePlayer({ doc, root, askProxy }) {
  const video = doc.createElement('video');
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  let take = null; // the strip whose take is loaded
  let watch = null;
  let until = null; // where a part heard on its own ends

  /** Marks the word being said. Only classes change: nothing is drawn again while it plays. */
  function follow() {
    const t = video.currentTime;
    if (until !== null && t >= until) { until = null; video.pause(); }
    const words = take?.words ?? [];
    const at = words.findIndex((w) => t >= w.start && t < w.end);
    root.querySelector('.tk-word.now')?.classList.remove('now');
    if (at >= 0) root.querySelector(`[data-strip="${take.id}"] .tk-word[data-i="${at}"]`)?.classList.add('now');
  }
  video.addEventListener('timeupdate', follow);

  function load(strip) {
    watch?.abort();
    watch = new AbortController();
    video.pause();
    until = null;
    const url = [strip.proxyUrl, strip.url].find((u) => ownFile(u)) ?? '';
    const poster = strip.frames[0] ? `/api/takes/${encodeURIComponent(strip.id)}/frame?t=${strip.frames[0]}` : '';
    if (poster && ownPath(poster, ['/api/takes/'])) video.poster = poster; else video.removeAttribute('poster');
    video.src = url;
    video.setAttribute('aria-label', fmt(TAKES.playLabel, { take: strip.label }));
    const { signal } = watch;
    if (!strip.proxyUrl) watchProxy({ takeId: strip.id, ask: askProxy, use: (copy) => swapSource(video, copy, signal), signal });
  }

  return Object.freeze({
    video,
    /** After each drawing: `strip` is the open one, or null. */
    place(strip) {
      const slot = strip ? root.querySelector(`[data-player="${strip.id}"]`) : null;
      if (!slot) {
        video.pause();
        return;
      }
      const fresh = take?.id !== strip.id;
      take = strip;
      if (fresh) load(strip);
      if (video.parentNode !== slot) slot.append(video);
      follow();
    },
    /** Plays from `seconds`; with `end`, only up to there. */
    seek(seconds, end = null) {
      if (!Number.isFinite(seconds)) return;
      until = Number.isFinite(end) ? end : null;
      video.currentTime = seconds;
      video.play()?.catch(() => {});
    },
    stop() {
      watch?.abort();
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
  });
}
