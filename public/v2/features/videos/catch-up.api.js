// The server side of "Post it now" (W0.4 F3): the offers that come beside a video, and his click on one.
import { reloadVideo } from './videos.api.js';

const http = async (method, path, body) => (await import('../../core/dom.js')).api(method, path, body);

/** The video's detail with its open offers as `catchUp`. A failure to read the offers leaves the page as it was: no offers. */
export async function withOffers(id, detail) {
  const read = await http('GET', `/api/content/${encodeURIComponent(id)}/catch-up`).catch(() => null);
  return { ...detail, catchUp: read?.offers ?? [] };
}

/** His click: the offer's key goes back to the server, which checks it again. Then the video is read again. */
export async function catchUpPost(id, postId, key) {
  const done = await http('POST', `/api/posts/${encodeURIComponent(postId)}/catch-up`, { key });
  await reloadVideo(id);
  return done;
}
