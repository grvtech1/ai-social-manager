// What the effects panel reads besides the draft: the captured pages of the points and effects (an existing GET address), his saved
// looks and his outline in one picture. Browser only: the calls are the app's `api` transport.
import { ownFile } from '../../core/own-path.js';
import { ownPage } from './fx.page.from.js';

const enc = encodeURIComponent;

const loadImage = (url, win) => new Promise((done, fail) => {
  const image = new win.Image();
  image.addEventListener('load', () => done(image), { once: true });
  image.addEventListener('error', () => fail(new Error('picture')), { once: true });
  image.src = url;
});

/** The captured pages this video shows: those of its points, and those its effects bring with them. */
const pagesNamed = (pkg) => [...(pkg?.scenes ?? []).map((s) => (s.broll?.kind === 'page' ? s.broll.assetId : null)),
  ...(pkg?.editSettings?.effects ?? []).map((e) => ownPage(e)?.assetId)].filter(Boolean);

/**
 * Those pages, by asset id. Each is asked for once; one that could not be loaded is named in failed() and asked for
 * again after retry().
 */
export function createPages({ api, onLoaded, win = globalThis }) {
  const asked = new Map();
  const pages = {};
  const failed = new Set();

  /** The page of one asset, once it is there. */
  function load(id) {
    if (!asked.has(id)) {
      asked.set(id, api('GET', `/api/assets/${enc(id)}/page`).then(async (answer) => {
        if (!ownFile(answer.asset?.url)) throw new Error('picture');
        const image = await loadImage(answer.asset.url, win);
        pages[id] = { original_name: answer.asset.original_name, width: image.naturalWidth, height: image.naturalHeight, words: answer.words, css: answer.css, fields: answer.fields, blurred: answer.blurred, image };
        return pages[id];
      }).catch((err) => { failed.add(id); throw err; }));
    }
    return asked.get(id);
  }

  return Object.freeze({
    get: () => pages,
    failed: () => failed,
    load,
    retry() {
      for (const id of failed) asked.delete(id);
      failed.clear();
    },
    want(pkg) {
      for (const id of pagesNamed(pkg)) if (!asked.has(id)) load(id).then(onLoaded, onLoaded); // the panel then says why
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
