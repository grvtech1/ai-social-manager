// Runs in the render's private browser (served by footage-render-server.js, never imported by Node). footage-render.js
// calls it one frame at a time: the input frames come in as raw bytes, the drawn frame goes back the same way. It is not
// waited for: at most one drawn frame is on its way while the next is drawn, and flush() waits for the last.
const canvas = document.createElement('canvas');
let compositor = null;
let size = null;
let drawn = null; // two pictures, reused: one is on its way back while the next is read
let sending = null; // the picture on its way: resolves to null, or to what went wrong

async function bytes(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`A picture could not be read (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

const handBack = (k, body) => fetch(`out/${k}`, { method: 'POST', body }).then(
  (sent) => (sent.ok ? null : new Error(`A drawn frame could not be handed back (${sent.status}).`)),
  (error) => error,
);

/** Waits until the picture on its way is there; throws what went wrong with it. */
async function handedBack() {
  const failed = await sending;
  sending = null;
  if (failed) throw failed;
}

/** A made-up picture with every value of every channel, sharp against its neighbours. */
function pattern({ width, height }) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; p < width * height; p += 1, i += 4) {
    data[i] = (p * 7) & 255;
    data[i + 1] = (p * 13 + (p >> 8) * 5) & 255;
    data[i + 2] = (p * 29 + (p >> 4)) & 255;
    data[i + 3] = 255;
  }
  return { data, width, height };
}

window.host = {
  canvas,

  async start({ width, height }) {
    const { createCompositor } = await import('./fx/runtime/index.js');
    size = { width, height };
    compositor = createCompositor(canvas, size);
    drawn = [0, 1].map(() => new Uint8Array(width * height * 4));
    return compositor.info;
  },

  /** How far an untouched picture comes back from the chip: the largest difference of 255. */
  async identity(part) {
    const picture = pattern(size);
    await compositor.load(part);
    compositor.draw(0, { a: picture }, { moments: 1 });
    const [back] = drawn;
    compositor.read(back);
    let worst = 0;
    for (let i = 0; i < back.length; i += 1) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(back[i] - picture.data[i]));
    return worst;
  },

  /** `page`: the size of the page picture the part names; `font`: the part prints a stamp; `wall`: it goes behind him. */
  async load(part, { page, font, wall } = {}) {
    await compositor.load(part, {
      ...(page ? { page: { data: await bytes('in/page/0'), ...page } } : {}),
      ...(font ? { font: await bytes('in/font/0') } : {}),
      ...(wall ? { wall: { data: await bytes('in/wall/0'), ...size } } : {}),
    });
  },

  /** Part frame k. `wants`: the video frame of each input (`him`: his cut-out, one byte a pixel). Errors come back as { error, lost }. */
  async frame(k, wants, moments) {
    try {
      const t0 = performance.now();
      const sources = {};
      for (const [key, n] of Object.entries(wants)) sources[key] = { data: await bytes(`in/${key}/${n}`), ...size };
      const t1 = performance.now();
      const made = compositor.draw(k, sources, { moments });
      // one pixel read back: the chip has finished drawing, so the time is the drawing's own
      canvas.getContext('webgl2').readPixels(0, 0, 1, 1, WebGL2RenderingContext.RGBA, WebGL2RenderingContext.UNSIGNED_BYTE, new Uint8Array(4));
      const t2 = performance.now();
      const picture = drawn[k % 2];
      compositor.read(picture);
      if (compositor.isLost()) throw new Error('The graphics chip was lost.');
      await handedBack(); // the one before is there: they arrive in order, and never more than one is on its way
      sending = handBack(k, picture);
      return { moments: made.moments, inMs: t1 - t0, drawMs: t2 - t1, outMs: performance.now() - t2 };
    } catch (error) {
      return { error: String(error?.message ?? error), lost: compositor.isLost() };
    }
  },

  /** After the last frame: it is handed back too, or { error, lost } says why not. */
  async flush() {
    try {
      await handedBack();
      return {};
    } catch (error) {
      return { error: String(error?.message ?? error), lost: compositor.isLost() };
    }
  },
};
document.title = 'ready';
