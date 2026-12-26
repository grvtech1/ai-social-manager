// The app makes a take's stills one at a time and turns a long queue away (src/media/take-frames.js: 503 past twenty). A
// sheet of takes asks for more than that the first time, so a still that did not come is asked for again, a little later.
const TRIES = 8;
const WAIT = 900;

export function retryFrame(img, timers = globalThis) {
  if (img?.tagName !== 'IMG' || !img.isConnected) return;
  const done = Number(img.dataset.tries ?? 0);
  if (done >= TRIES) return;
  img.dataset.tries = String(done + 1);
  timers.setTimeout(() => { if (img.isConnected) img.setAttribute('src', img.getAttribute('src')); }, WAIT * (done + 1));
}
