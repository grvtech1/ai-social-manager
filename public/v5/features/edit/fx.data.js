// What the effects panel reads besides the draft: the captured pages of the points (an existing GET address) and his saved
// looks. Browser only: the calls are the app's `api` transport.
import { ownFile } from '../../core/own-path.js';

const enc = encodeURIComponent;

const loadImage = (url, win) => new Promise((done, fail) => {
  const image = new win.Image();
  image.addEventListener('load', () => done(image), { once: true });
  image.addEventListener('error', () => fail(new Error('picture')), { once: true });
  image.src = url;
});

/**
 * The pages of the points that show a web page, by asset id. Each is asked for once; one that could not be loaded is
 * named in failed() and asked for again after retry().
 */
export function createPages({ api, onLoaded, win = globalThis }) {
  const asked = new Set();
  const pages = {};
  const failed = new Set();
  return Object.freeze({
    get: () => pages,
    failed: () => failed,
    retry() {
      for (const id of failed) asked.delete(id);
      failed.clear();
    },
    want(pkg) {
      for (const scene of pkg?.scenes ?? []) {
        const id = scene.broll?.kind === 'page' ? scene.broll.assetId : null;
        if (!id || asked.has(id)) continue;
        asked.add(id);
        api('GET', `/api/assets/${enc(id)}/page`).then(async (answer) => {
          if (!ownFile(answer.asset?.url)) throw new Error('picture');
          const image = await loadImage(answer.asset.url, win);
          pages[id] = { width: image.naturalWidth, height: image.naturalHeight, words: answer.words, css: answer.css, fields: answer.fields, blurred: answer.blurred, image };
          onLoaded();
        }).catch(() => { failed.add(id); onLoaded(); }); // the panel then says why
      }
    },
  });
}

export const looksApi = (api) => Object.freeze({
  list: () => api('GET', '/api/effect-looks').then((r) => r.looks),
  save: (look) => api('POST', '/api/effect-looks', look).then((r) => r.looks),
  remove: (id) => api('POST', '/api/effect-looks/remove', { id }).then((r) => r.looks),
});
