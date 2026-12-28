// One object round the <video> of a video made of several takes (roll.model.js), with the face of the element: the page
// speaks screen time, the element plays the roll. It holds the piece it is in, so a time that stands twice on the roll
// is never mixed up. The player leads it from part to part (enter); without one it goes to the next piece of the VIDEO at the end of a piece. Without a roll (fileOf) each
// take's own file is put in the element in turn. Browser only.
const NEAR = 0.1; // s: a next piece that starts this close ahead is played on into, without a seek
const END = 0.005; // s: this close to a piece's end is its end
const READ = ['paused', 'ended', 'seeking', 'readyState', 'videoWidth', 'videoHeight', 'currentSrc', 'classList', 'dataset', 'error'];
const BOTH = ['playbackRate', 'preservesPitch', 'webkitPreservesPitch', 'volume', 'muted', 'src'];
const CALL = ['play', 'pause', 'load', 'getAttribute', 'setAttribute', 'removeAttribute', 'getBoundingClientRect'];

/**
 * video: the element (it plays the roll's file); roll(): the video of several takes as it stands now; signal: takes the
 * wrapper's listeners off. `element` is the element itself (for drawImage); `twin(other)` wraps a second element.
 * led: a player says where it goes on (edit.player.js), so by itself it only passes over a file that cannot be played.
 */
export function createRollVideo({ video, roll, signal, led = false, frames = globalThis }) {
  let seen = roll();
  let k = 0; // the piece it is in
  let wanted = 0; // the screen time he is at, kept while a file loads
  let parked = null; // { screen, raw, roll }: the time last asked for, while the element still stands where that put it (raw: rawTime then)
  let raf = 0;
  let going = false; // he pressed Play: a file put in meanwhile plays on
  const bad = new Set(); // takes' own files that cannot be played: their pieces are passed over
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
  const otherFile = (r) => Boolean(r.fileOf) && video.getAttribute('src') !== r.fileOf(k);
  /** The element at second `t` of the file the piece it is in plays. */
  function stand(r, t) {
    const swap = otherFile(r);
    if (swap) video.src = r.fileOf(k);
    video.currentTime = t;
    if (swap && going) video.play().catch(() => {});
  }
  const seek = (t) => {
    const r = now();
    wanted = t;
    k = r.pieceAt(t);
    const p = r.pieces[k];
    if (t - p.at > p.b - p.a && r.pieces[k + 1]) k += 1; // between two pieces: the next one is what plays
    parked = { screen: t, raw: t, roll: r.toRoll(t) };
    stand(r, parked.roll);
  };
  const time = () => {
    const r = now();
    if (parked && Math.abs(video.currentTime - parked.roll) > 0.001) parked = null;
    const t = parked ? parked.screen : r.toScreen(video.currentTime, k);
    if (video.readyState !== 0) wanted = t;
    return t;
  };
  /** Screen time that runs on over the edges of the piece, where the video plays more of the take than the screen has. */
  const rawTime = () => {
    time();
    return parked ? parked.raw : seen.pieces[k].at + video.currentTime - seen.rollStart(k);
  };
  /** To this part of the video: its second `t` (rawTime), or null: it runs on into it. */
  function enter(part, t) {
    const r = now();
    const before = k;
    k = r.pieceAt(part.from);
    if (k === before && t === null) return;
    const [raw, p] = [t ?? part.from, r.pieces[k]];
    const to = r.rollStart(k) + raw - p.at;
    wanted = part.from;
    parked = { screen: part.from, raw, roll: to };
    stand(r, to);
  }
  /** To the next piece of the video; false when this is the last one. */
  function forward(r) {
    let next = k + 1;
    while (r.pieces[next] && bad.has(r.fileOf?.(next))) next += 1;
    if (!r.pieces[next]) return false;
    k = next;
    const ahead = r.rollStart(k) - video.currentTime;
    if (!otherFile(r) && ahead >= -0.02 && ahead <= NEAR) return true;
    wanted = r.pieces[k].at; // a file that is loading comes back to this, never to the piece before
    parked = { screen: wanted, raw: wanted, roll: r.rollStart(k) };
    stand(r, parked.roll);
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
  listen('play', () => { going = true; if (!raf && !led) raf = frames.requestAnimationFrame(loop); });
  listen('pause', () => { going = false; halt(); });
  if (!led) listen('timeupdate', watch); // a tab in the back draws no frames
  listen('loadedmetadata', () => {
    if (Math.abs(video.currentTime - now().toRoll(wanted)) > 0.01) seek(wanted);
  });
  listen('ended', (event) => {
    const r = now();
    if (!led && forward(r)) video.play().catch(() => {}); // the file is over, the video is not
    else for (const fn of ends) fn(event);
  });
  listen('error', () => {
    const r = now();
    if (!r.fileOf) return;
    const was = going;
    bad.add(r.fileOf(k));
    if (forward(r) && was) video.play().catch(() => {});
  });
  signal?.addEventListener('abort', halt, { once: true });
  seek(0);

  const face = {
    element: video,
    ...(led ? { enter } : {}),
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
    rawTime: { get: rawTime },
    duration: { get: () => (Number.isFinite(video.duration) || now().fileOf ? now().take.seconds : video.duration) },
    ...Object.fromEntries(READ.map((name) => [name, { get: () => video[name] }])),
    ...Object.fromEntries(BOTH.map((name) => [name, { get: () => video[name], set: (value) => { video[name] = value; } }])),
  });
  return Object.freeze(face);
}
