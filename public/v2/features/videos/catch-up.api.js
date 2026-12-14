// The server side of "Post it now" (W0.4 F3): the offers that come beside a video, and his click on one.
import { reloadVideo } from './videos.api.js';

const http = async (method, path, body) => (await import('../../core/dom.js')).api(method, path, body);

/** The video's detail with its open offers as `catchUp`. A failure to read the offers leaves the page as it was: no offers. */
export async function withOffers(id, detail) {
  const read = await http('GET', `/api/content/${encodeURIComponent(id)}/catch-up`).catch(() => null);
  return { ...detail, catchUp: read?.offers ?? [] };
}

const inFlight = new Set();

/**
 * His click: the offer's key goes back to the server, which checks it again. Then the video is read again.
 * The button is off (aria-disabled, busy) from the click until the page draws the new state, so a double click sends one request and shows
 * no error; a second call for the same offer in the meantime does nothing. A request that fails turns the button on again.
 */
export async function catchUpPost(id, postId, key, btn = null, { send = http, reload = reloadVideo } = {}) {
  if (inFlight.has(key)) return null;
  inFlight.add(key);
  btn?.setAttribute('aria-disabled', 'true');
  btn?.setAttribute('aria-busy', 'true');
  try {
    let done;
    try {
      done = await send('POST', `/api/posts/${encodeURIComponent(postId)}/catch-up`, { key });
    } catch (err) {
      btn?.removeAttribute('aria-disabled');
      throw err;
    }
    await reload(id);
    return done;
  } finally {
    inFlight.delete(key);
  }
}
