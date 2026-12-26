// What the effects panel reads besides the draft: the captured pages of the points (an existing GET address), his saved
// looks and his outline in one picture. Browser only: the calls are the app's `api` transport.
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

const OUTLINE_MS = 20_000;

/**
 * His real outline in one picture of his take: ask(takeId, seconds) -> { boxes, image }, the image being his cut-out as a
 * gray picture. A picture is asked for once, one after the other, and given up after 20 seconds.
 */
export function createOutlines({ api, contentId, win = globalThis }) {
  const kept = new Map();
  let last = Promise.resolve();
  const within = (promise) => new Promise((done, fail) => {
    const timer = win.setTimeout(() => fail(new Error('That took too long.')), OUTLINE_MS);
    promise.then(done, fail).finally(() => win.clearTimeout(timer));
  });
  const found = async (takeId, time) => {
    const answer = await api('POST', '/api/fx-outline', { contentId, takeId, time });
    return { boxes: answer.boxes, image: await loadImage(answer.matte, win) };
  };
  return (takeId, time) => {
    const key = `${takeId}:${Math.round(time * 30)}`;
    if (kept.has(key)) return kept.get(key);
    const asked = last.then(() => within(found(takeId, time)));
    last = asked.catch(() => {});
    kept.set(key, asked);
    asked.catch(() => kept.delete(key)); // asked again on the next press
    return asked;
  };
}

export const looksApi = (api) => Object.freeze({
  list: () => api('GET', '/api/effect-looks').then((r) => r.looks),
  save: (look) => api('POST', '/api/effect-looks', look).then((r) => r.looks),
  remove: (id) => api('POST', '/api/effect-looks/remove', { id }).then((r) => r.looks),
});
