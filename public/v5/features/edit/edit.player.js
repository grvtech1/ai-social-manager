// App v5 P1C (PR C4): Play on his recording plays the video as it will be, part after part. Browser only: the pure decisions are play.model.js. While the video plays, each
// frame asks playStep() whether to go on or to go to the next part, sets the rate of that part, and reports the time.
import { holds, playFrom, playStep } from './play.model.js';

/**
 * video: the <video>, or the face of one that holds several takes (roll.video.js: rawTime, enter); parts(): what is played now, in its order (play.model.js); onTime(t): each
 * frame and on seek; onState(playing): when it starts or stops; onEnd(): after the last part, the time to go on from (null = stop); signal: removes the listeners.
 * Returns { toggle(), seek(t), stop() }.
 */
export function createPlayer({ video, parts, onTime, onState, onEnd = () => null, signal, frames = globalThis }) {
  let raf = 0;
  let was = null; // the part it plays; a seek of anybody else to another place ends that
  // A part he sped up plays at its speed here too, his voice at its own pitch (as the join's atempo keeps it).
  video.preservesPitch = true;
  video.webkitPreservesPitch = true;
  const now = () => video.rawTime ?? video.currentTime;

  function enter({ part, seek }) {
    was = part;
    if (video.enter) video.enter(part, seek); else if (seek !== null) video.currentTime = seek;
    const rate = part.rate ?? 1;
    if (video.playbackRate !== rate) video.playbackRate = rate;
  }
  /** One look: it goes on, in this part or in the next one (true), or it is over. ended: the file is over, the video may not be. */
  function goOn(ended = false) {
    const step = playStep(parts(), now(), was, ended);
    if (step.part) { enter(step); return true; }
    const to = onEnd();
    if (to === null) return false;
    video.currentTime = to;
    enter(playFrom(parts(), to));
    return true;
  }
  const look = () => {
    if (video.paused) return;
    const on = goOn();
    if (!on) video.pause();
    onTime(video.currentTime);
  };
  const halt = () => { if (raf) frames.cancelAnimationFrame(raf); raf = 0; };
  const tick = () => { raf = 0; look(); if (!video.paused) raf = frames.requestAnimationFrame(tick); };
  const listen = (type, fn) => video.addEventListener(type, fn, { signal });
  listen('play', () => { onState(true); if (!raf) raf = frames.requestAnimationFrame(tick); });
  listen('pause', () => { halt(); if (!video.ended) onState(false); }); // at the end of the file 'ended' comes next and knows
  listen('timeupdate', look); // a tab in the back draws no frames
  listen('seeking', () => { if (was && !holds(was, now())) was = null; });
  listen('seeked', () => onTime(video.currentTime));
  listen('ended', () => { if (goOn(true)) video.play().catch(() => onState(false)); else onState(false); });
  return Object.freeze({
    toggle() {
      if (!video.paused) { video.pause(); return; }
      const from = playFrom(parts(), now(), was);
      if (from === null) return;
      enter(from);
      video.play().catch(() => onState(false));
    },
    seek(t) { was = null; video.currentTime = Math.max(0, t); onTime(video.currentTime); },
    stop() { halt(); if (!video.paused) video.pause(); },
  });
}
