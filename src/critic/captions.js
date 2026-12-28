// Where a voice is heard and no caption shows. Pure: the captions as filed by the render (timings.captionTimes) and the loudness of his voice alone.
const FRAMES = 100; // loudness readings a second (audio.js frameLevels, 10 ms)

/**
 * [{ from, to, said }]: a stretch without a caption in which at least `least` seconds are louder than `gate`; `from` and `to` are where the
 * voice starts and stops in it. A sentence whose caption he hid himself (`off`) is no stretch without a caption.
 */
export function captionGaps({ shown, off = [], speech, gate, least = 1 }) {
  const held = new Uint8Array(speech.length);
  for (const [from, to] of [...shown, ...off]) held.fill(1, Math.max(0, Math.round(from * FRAMES)), Math.min(speech.length, Math.round(to * FRAMES)));
  const found = [];
  let start = -1;
  for (let f = 0; f <= speech.length; f += 1) {
    const free = f < speech.length && !held[f];
    if (free && start < 0) start = f;
    if (free || start < 0) continue;
    const loud = [];
    for (let i = start; i < f; i += 1) if (speech[i] >= gate) loud.push(i);
    if (loud.length >= least * FRAMES) found.push({ from: loud[0] / FRAMES, to: (loud.at(-1) + 1) / FRAMES, said: loud.length / FRAMES });
    start = -1;
  }
  return found;
}
