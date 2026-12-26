// The render's own drawing page (footage-render-page.js) without a browser: its code runs here, against the job's real
// server, and draws on a stand-in for the graphics. For the pictures of him and of the empty wall behind him.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const GRAPHICS = "import('./fx/runtime/index.js')";
const PAGE = fs.readFileSync(new URL('../src/media/footage-render-page.js', import.meta.url), 'utf8');
/** What the stand-in puts behind him: one flat colour, as a page of a book would be. */
export const BEHIND = Object.freeze([200, 180, 60]);

/** The seam's rule: nearly all of him = the camera's pixel; at his edge the wall's colour goes out and the new one comes in. */
export function createCompositor(_canvas, { width, height }) {
  let part = null;
  let empty = null;
  let made = null;
  return {
    info: { renderer: 'stand-in', software: false },
    async load(next, { wall } = {}) { [part, empty] = [next, wall ?? null]; },
    draw(k, { a, him }) {
      made = Uint8Array.from(a.data);
      if (part.inputs.him) {
        if (him.data.length !== width * height || empty.data.length !== width * height * 4) throw new Error('the wrong pictures of him');
        for (let i = 0; i < him.data.length; i += 1) {
          const share = him.data[i] / 255;
          if (share < 0.97) for (let p = 0; p < 3; p += 1) made[i * 4 + p] = a.data[i * 4 + p] + (1 - share) * (BEHIND[p] - empty.data[i * 4 + p]);
        }
      }
      return { moments: 1 };
    },
    read: (into) => into.set(made),
    isLost: () => false,
  };
}

/** A `launch` for the host. Says in `opened` how often a page was opened. */
export function pageWithoutBrowser(opened = []) {
  return async () => {
    let page = null;
    const answer = async (method, params) => {
      if (method === 'Target.createTarget') {
        assert.ok(PAGE.includes(GRAPHICS));
        const gl = { readPixels() {}, RGBA: 0, UNSIGNED_BYTE: 0 };
        page = { window: {}, document: { title: '', createElement: () => ({ getContext: () => gl }) } };
        new Function('window', 'document', 'WebGL2RenderingContext', 'fetch', 'graphics', PAGE.replace(GRAPHICS, 'graphics'))(
          page.window, page.document, gl, (path, options) => fetch(new URL(path, params.url), options), { createCompositor });
        opened.push(params.url);
        return { targetId: 't' };
      }
      if (method === 'Target.attachToTarget') return { sessionId: 's' };
      return { result: { value: await new Function('host', 'document', `return ${params.expression}`)(page.window.host, page.document) } };
    };
    return { cdp: { send: answer }, close: async () => {} };
  };
}
