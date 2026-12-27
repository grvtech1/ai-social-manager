// App v5 P1C (PR C4): Play on his take video, skipping cut words. Browser only: the pure decisions are play.model.js.
// While the video plays, each frame asks playStep() whether to go on, jump over a cut, or stop, sets the rate of the
// stretch it is in (rateAt: a sped part, else the pace), and reports the time.
import { playFrom, playStep, rateAt } from './play.model.js';

/**
 * video: the <video>; spans(): the kept stretches now (playSpans of the current doc); onTime(t): each frame and on seek;
 * onState(playing): when it starts or stops; onEnd(): after the last stretch, the time to go on from (null = stop); signal: removes the listeners. Returns { toggle(), seek(t), stop() }.
 */
export function createPlayer({ video, spans, onTime, onState, onEnd = () => null, signal, frames = globalThis }) {
  let raf = 0;
  // A part he sped up plays at its speed here too, his voice at its own pitch (as the join's atempo keeps it).
  video.preservesPitch = true;
  video.webkitPreservesPitch = true;
  const tick = () => {
    raf = 0;
    if (video.paused) return;
    const step = playStep(spans(), video.currentTime);
    const goOn = step.stop ? onEnd() : null;
    if (step.stop && goOn === null) { video.pause(); return; }
    const to = goOn ?? step.seek;
    if (to !== null) video.currentTime = to;
    const rate = rateAt(spans(), video.currentTime);
    if (video.playbackRate !== rate) video.playbackRate = rate;
    onTime(video.currentTime);
    raf = frames.requestAnimationFrame(tick);
  };
  video.addEventListener('play', () => { onState(true); if (!raf) raf = frames.requestAnimationFrame(tick); }, { signal });
  video.addEventListener('pause', () => { if (raf) frames.cancelAnimationFrame(raf); raf = 0; onState(false); }, { signal });
  video.addEventListener('seeked', () => onTime(video.currentTime), { signal });
  video.addEventListener('ended', () => video.pause(), { signal });
  return Object.freeze({
    toggle() {
      if (!video.paused) { video.pause(); return; }
      const from = playFrom(spans(), video.currentTime);
      if (from === null) return;
      if (Math.abs(video.currentTime - from) > 0.01) video.currentTime = from;
      video.play().catch(() => onState(false));
    },
    seek(t) { video.currentTime = Math.max(0, t); onTime(video.currentTime); },
    stop() { if (raf) frames.cancelAnimationFrame(raf); raf = 0; if (!video.paused) video.pause(); },
  });
}
