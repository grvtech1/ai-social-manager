// One object round the <video> of a video made of several takes (roll.model.js), with the face of the element: the page
// speaks screen time, the element plays the roll. It holds the piece it is in, so a time that stands twice on the roll
// is never mixed up, and at the end of a piece it goes to the next piece of the VIDEO. Browser only.
const NEAR = 0.1; // s: a next piece that starts this close ahead is played on into, without a seek
const END = 0.005; // s: this close to a piece's end is its end
const READ = ['paused', 'ended', 'seeking', 'readyState', 'videoWidth', 'videoHeight', 'currentSrc', 'classList', 'dataset', 'error'];
const BOTH = ['playbackRate', 'preservesPitch', 'webkitPreservesPitch', 'volume', 'muted', 'src'];
const CALL = ['play', 'pause', 'load', 'getAttribute', 'setAttribute', 'removeAttribute', 'getBoundingClientRect'];

/**
 * video: the element (it plays the roll's file); roll(): the video of several takes as it stands now; signal: takes the
 * wrapper's listeners off. `element` is the element itself (for drawImage); `twin(other)` wraps a second element.
 */
export function createRollVideo({ video, roll, signal, frames = globalThis }) {
  let seen = roll();
  let k = 0; // the piece it is in
  let wanted = 0; // the screen time he is at, kept while a file loads
  let parked = null; // { screen, roll }: the time last asked for, while the element still stands where that put it
  let raf = 0;
  const ends = new Set(); // 'ended' listeners: told when the video ends, not when the roll's file does

  /** The video as it stands now. When its order changed, the same moment of the same take stays in the player. */
  function now() {
    const r = roll();
    if (r === seen) return r;
    if (r.sig !== seen.sig) {
      const p = seen.pieces[k];
      const into = Math.min(p.b - p.a, Math.max(0, video.currentTime - seen.rollStart(k)));
      wanted = r.fromTake(p.takeId, p.a + into);
      k = r.pieceAt(wanted);
    }
    seen = r;
    parked = null;
    return r;
  }
  const seek = (t) => {
    const r = now();
    wanted = t;
    k = r.pieceAt(t);
    const p = r.pieces[k];
    if (t - p.at > p.b - p.a && r.pieces[k + 1]) k += 1; // between two pieces: the next one is what plays
    parked = { screen: t, roll: r.toRoll(t) };
    video.currentTime = parked.roll;
  };
  const time = () => {
    const r = now();
    if (parked && Math.abs(video.currentTime - parked.roll) > 0.001) parked = null;
    const t = parked ? parked.screen : r.toScreen(video.currentTime, k);
    if (video.readyState !== 0) wanted = t;
    return t;
  };
  /** To the next piece of the video; false when this is the last one. */
  function forward(r) {
    if (!r.pieces[k + 1]) return false;
    k += 1;
    const ahead = r.rollStart(k) - video.currentTime;
    if (ahead < -0.02 || ahead > NEAR) video.currentTime = r.rollStart(k);
    return true;
  }
  function watch() {
    if (video.paused || video.seeking) return;
    const r = now();
    if (video.currentTime < r.rollEnd(k) - END) return;
    if (!forward(r)) video.pause();
  }
  const loop = () => {
    raf = 0;
    if (video.paused) return;
    watch();
    raf = frames.requestAnimationFrame(loop);
  };
  const halt = () => { if (raf) frames.cancelAnimationFrame(raf); raf = 0; };
  const listen = (type, fn) => video.addEventListener(type, fn, { signal });
  listen('play', () => { if (!raf) raf = frames.requestAnimationFrame(loop); });
  listen('pause', halt);
  listen('timeupdate', watch); // a tab in the back draws no frames
  listen('loadedmetadata', () => {
    if (Math.abs(video.currentTime - now().toRoll(wanted)) > 0.01) seek(wanted);
  });
  listen('ended', (event) => {
    const r = now();
    if (r.pieces[k + 1]) { // the file is over, the video is not
      k += 1;
      video.currentTime = r.rollStart(k);
      video.play().catch(() => {});
    } else for (const fn of ends) fn(event);
  });
  signal?.addEventListener('abort', halt, { once: true });
  seek(0);

  const face = {
    element: video,
    twin: (other) => createRollVideo({ video: other, roll, signal, frames }),
    addEventListener(type, fn, options) {
      if (type !== 'ended') return video.addEventListener(type, fn, options);
      ends.add(fn);
      options?.signal?.addEventListener('abort', () => ends.delete(fn), { once: true });
      return undefined;
    },
    removeEventListener(type, fn, options) {
      if (type === 'ended') ends.delete(fn); else video.removeEventListener(type, fn, options);
    },
  };
  for (const name of CALL) face[name] = (...args) => video[name]?.(...args);
  Object.defineProperties(face, {
    currentTime: { get: time, set: seek },
    duration: { get: () => (Number.isFinite(video.duration) ? now().take.seconds : video.duration) },
    ...Object.fromEntries(READ.map((name) => [name, { get: () => video[name] }])),
    ...Object.fromEntries(BOTH.map((name) => [name, { get: () => video[name], set: (value) => { video[name] = value; } }])),
  });
  return Object.freeze(face);
}
